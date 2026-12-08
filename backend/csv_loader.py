import csv
import io
from collections import Counter
import pandas as pd
import numpy as np
from datetime import datetime, timedelta
import logging
import os
import traceback
from .db import set_global_time, DB_PATH
from .storage import channel_writers

# 로깅 설정
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

def sanitize_parameter_name(param_name):
    """Keep source channel names intact (including hyphens)."""
    return param_name


def parse_original_name_map(text):
    """Explicit, exact names only; never guess dash/underscore substitutions."""
    if not text:
        return {}
    if not isinstance(text, str) or len(text.encode('utf-8')) > 262_144:
        raise ValueError('Original name map must be a UTF-8 CSV of at most 256 KiB')
    reader = csv.reader(io.StringIO(text.lstrip('\ufeff'), newline=''), strict=True)
    if next(reader, None) != ['source_name', 'original_name']:
        raise ValueError('Name map header must be source_name,original_name')
    result = {}
    for row in reader:
        if not row:
            continue
        if len(row) != 2 or any(not n.strip() or '\x00' in n or '\n' in n or '\r' in n or len(n)>2048 for n in row):
            raise ValueError('Each name map row requires two nonempty exact names')
        source, original = row
        if source in result:
            raise ValueError('Duplicate source name in map: '+source)
        result[source] = original
    return result


def resolve_channel_names(source_names, original_name_map=None):
    """Resolve names before writing any channel, including untouched names."""
    mapping = original_name_map or {}
    source_names = list(source_names)
    if len(source_names) != len(set(source_names)):
        raise ValueError('Duplicate source channel names')
    unknown = sorted(set(mapping)-set(source_names))
    if unknown:
        raise ValueError('Name map refers to absent source channels: '+repr(unknown[:20]))
    result = {name: mapping.get(name, name) for name in source_names}
    duplicates = [name for name, count in Counter(result.values()).items() if count > 1]
    if duplicates:
        raise ValueError('Original name map would merge distinct channels: '+repr(duplicates[:20]))
    return result


def parse_time(time_str):
    """
    Parse time string in format 'DDD:HH:MM:SS.mmmUUU' to total seconds
    """
    try:
        # Handle NaN and invalid values
        if pd.isna(time_str) or str(time_str).lower() in ['nan', 'none', '']:
            logger.warning(f"Skipping invalid time value: {time_str}")
            return None
        
        time_str = str(time_str).strip()
        if not time_str:
            logger.warning(f"Skipping empty time value")
            return None
        
        # Handle both formats: 'DDD HH:MM:SS.mmmUUU' and 'DDD:HH:MM:SS.mmmUUU'
        if ' ' in time_str:
            # Original format: 'DDD HH:MM:SS.mmmUUU'
            date_part, time_part = time_str.split()
        else:
            # Fixed-wing format: 'DDD:HH:MM:SS.mmmUUU'
            # Split by first colon to separate day and time
            parts = time_str.split(':', 1)
            if len(parts) != 2:
                raise ValueError(f"Invalid time format: {time_str}")
            date_part, time_part = parts[0], parts[1]
        
        # Convert day of year to total days
        day_of_year = int(date_part)
        total_days = day_of_year - 1  # 0-based day count
        
        # Parse time part (HH:MM:SS.mmmUUU)
        time_parts = time_part.split('.')
        base_time = datetime.strptime(time_parts[0], '%H:%M:%S')
        
        # Calculate total seconds
        total_seconds = (
            total_days * 24 * 3600 +  # days to seconds
            base_time.hour * 3600 +   # hours to seconds
            base_time.minute * 60 +   # minutes to seconds
            base_time.second          # seconds
        )
        
        # Add microseconds if present (no dot separator in microseconds)
        if len(time_parts) > 1:
            microseconds = int(time_parts[1].ljust(6, '0')[:6])
            total_seconds += microseconds / 1_000_000
            
        return total_seconds
    except Exception as e:
        logger.error(f"Error parsing time string {time_str}: {str(e)}")
        return None

def parse_time_series(series):
    """Vectorized DDD HH:MM:SS.ffffff / DDD:HH:MM:SS.ffffff parser."""
    text = series.astype('string').str.strip()
    parts = text.str.extract(
        r'^(?P<day>\d{1,3})(?:\s+|:)(?P<hour>\d{1,2}):'
        r'(?P<minute>\d{2}):(?P<second>\d{2})(?:\.(?P<fraction>\d+))?$'
    )
    day = pd.to_numeric(parts['day'], errors='coerce')
    hour = pd.to_numeric(parts['hour'], errors='coerce')
    minute = pd.to_numeric(parts['minute'], errors='coerce')
    second = pd.to_numeric(parts['second'], errors='coerce')
    fraction_text = parts['fraction'].fillna('').str.slice(0, 6).str.pad(6, side='right', fillchar='0')
    microseconds = pd.to_numeric(fraction_text, errors='coerce').fillna(0)

    valid = (day.between(1, 366) & hour.between(0, 23) &
             minute.between(0, 59) & second.between(0, 59))
    result = ((day - 1) * 86400 + hour * 3600 + minute * 60 + second +
              microseconds / 1_000_000)
    return result.where(valid).astype('float64')


def process_csv_file(filepath, file_type='regular', original_name_map=None):
    """Stream a wide CSV into SQLite using two physical file scans."""
    try:
        logger.info(f"Processing CSV file: {filepath} (type: {file_type})")

        # Inspect literal CSV headers before pandas can mangle duplicate names.
        with open(filepath,encoding='utf-8-sig',newline='') as source:
            header=next((row for row in csv.reader(source) if row and any(row)),[])
        duplicates=[name for name,count in Counter(n for n in header if n).items() if count>1]
        if duplicates:raise ValueError('Duplicate original CSV headers: '+', '.join(duplicates[:20]))
        if not header or not header[0]:raise ValueError('CSV time column must have a name')
        header_df = pd.read_csv(filepath, nrows=0, encoding='utf-8-sig')
        if len(header)!=len(header_df.columns):raise ValueError('CSV header parser mismatch')
        all_columns=[name for name in header if name]
        if any(name!=header_df.columns[i] for i,name in enumerate(header) if name):
            raise ValueError('CSV parser changed an original channel name; import stopped')
        if len(all_columns) < 2:
            raise ValueError("CSV must have at least a time and a data column.")
        time_col = all_columns[0]
        data_cols = all_columns[1:]
        resolved_names = resolve_channel_names(data_cols, original_name_map)
        parameter_names = [resolved_names[n] for n in data_cols]  # Exact header or explicit original name.
        if len(set(parameter_names)) != len(parameter_names):
            raise ValueError("CSV parameter names must be unique.")

        # Pass 1 reads only the time column to establish the absolute dataset range.
        time_iterator = pd.read_csv(
            filepath, usecols=[time_col], chunksize=1_000_000,
            na_values=['', 'nan', 'NaN'], encoding='utf-8'
        )
        global_start_time = float('inf')
        max_end_time = float('-inf')
        for chunk_index, chunk in enumerate(time_iterator):
            if file_type == 'fixed_wing' and chunk_index == 0:
                chunk = chunk.iloc[2:]
            valid_times = parse_time_series(chunk[time_col]).dropna()
            if not valid_times.empty:
                global_start_time = min(global_start_time, float(valid_times.min()))
                max_end_time = max(max_end_time, float(valid_times.max()))

        if global_start_time == float('inf'):
            raise ValueError("No valid time data found.")

        set_global_time(global_start_time, max_end_time,
                        time_basis='day_of_year_seconds')
        logger.info(f"Global time determined: {global_start_time} to {max_end_time}")

        # Pass 2 reads every data column together. Limit cells per chunk so wide
        # CSV files stay memory-bounded while the physical file is scanned once.
        target_cells = 2_000_000
        chunk_rows = max(1_000, min(250_000, target_cells // len(all_columns)))
        logger.info(
            f"Streaming {len(data_cols)} CSV channels in one pass "
            f"({chunk_rows} rows per chunk)."
        )
        iterator = pd.read_csv(
            filepath, usecols=all_columns, chunksize=chunk_rows,
            na_values=['', 'nan', 'NaN'], encoding='utf-8'
        )

        with channel_writers(DB_PATH, parameter_names) as writers:
            for chunk_index, chunk_df in enumerate(iterator):
                if file_type == 'fixed_wing' and chunk_index == 0:
                    chunk_df = chunk_df.iloc[2:]
                if chunk_df.empty:
                    continue

                time_series = parse_time_series(chunk_df[time_col])
                mask = time_series.notna()
                if not mask.any():
                    continue
                relative_time = (
                    time_series[mask].to_numpy(dtype=np.float64) - global_start_time
                )

                for data_col, parameter_name in zip(data_cols, parameter_names):
                    value_data = pd.to_numeric(
                        chunk_df.loc[mask, data_col], errors='coerce'
                    ).to_numpy(dtype=np.float64)
                    writers[parameter_name].append(relative_time, value_data)
        return parameter_names

    except Exception as e:
        logger.error(f"Error processing CSV file: {str(e)}")
        logger.error(traceback.format_exc())
        raise Exception(f"Error processing CSV file: {str(e)}")
    finally:
        try:
            if os.path.exists(filepath):
                os.remove(filepath)
                logger.info(f"Cleaned up uploaded CSV file: {filepath}")
        except Exception as e:
            logger.warning(f"Failed to clean up uploaded file: {str(e)}")
