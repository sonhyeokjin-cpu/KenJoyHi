import sqlite3
from contextlib import closing
import numpy as np
import os
import logging
import atexit
import sys
import traceback
import stat
import threading

# 로깅 설정
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# 실행 파일 기준 상대 경로로 DB 경로 설정
if getattr(sys, 'frozen', False):
    # PyInstaller로 패키징된 경우
    # 임시 폴더를 사용 (templates, static 등이 포함된 곳)
    application_path = sys._MEIPASS
    # 데이터 저장용 경로는 실행 파일 폴더 사용
    data_path = os.path.dirname(sys.executable)
else:
    # 일반 Python 실행의 경우
    application_path = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    data_path = application_path

data_path = os.path.abspath(os.environ.get('WAVELAB_DATA_DIR') or data_path)
DB_PATH = os.path.join(data_path, 'data', 'timeseries.db')
logger.info(f"Database path set to: {DB_PATH}")

# 데이터베이스 초기화 상태 추적
_db_initialized = False
_database_reset_lock = threading.RLock()

def ensure_data_directory():
    """데이터 디렉토리가 존재하는지 확인하고 생성"""
    try:
        data_dir = os.path.dirname(DB_PATH)
        if not os.path.exists(data_dir):
            os.makedirs(data_dir)
            logger.info(f"Created data directory at {data_dir}")
        
        # 쓰기 권한 확인 및 설정
        if not os.access(data_dir, os.W_OK):
            os.chmod(data_dir, stat.S_IWRITE | stat.S_IEXEC | stat.S_IREAD)
            logger.info(f"Added write permissions to data directory: {data_dir}")
        
        # 테스트 파일로 쓰기 권한 확인
        test_file = os.path.join(data_dir, '.test_write')
        try:
            with open(test_file, 'w') as f:
                f.write('test')
            os.remove(test_file)
            logger.info(f"Write permission test successful for data directory")
        except Exception as e:
            logger.error(f"Write permission test failed for data directory: {str(e)}")
            raise Exception(f"No write permission for data directory: {data_dir}")
            
        return True
    except Exception as e:
        logger.error(f"Error creating data directory: {str(e)}")
        logger.error(traceback.format_exc())
        return False

def cleanup_database():
    """Session data is persistent; closing the UI must never discard it."""
    return

def init_db():
    """
    Initialize the SQLite database
    """
    global _db_initialized
    conn = None
    try:
        logger.info(f"Initializing database at {DB_PATH}")
        
        # Ensure data directory exists with proper permissions
        if not ensure_data_directory():
            raise Exception("Failed to create data directory")
        
        # 데이터베이스 연결
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # Create tables
        try:
            # Create parameters table
            c.execute('''
                CREATE TABLE IF NOT EXISTS parameters (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT UNIQUE NOT NULL
                )
            ''')
            logger.info("Created parameters table")
            
            # Create timeseries table
            c.execute('''
                CREATE TABLE IF NOT EXISTS timeseries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    parameter_id INTEGER,
                    level INTEGER,
                    time_data BLOB,
                    value_data BLOB,
                    FOREIGN KEY (parameter_id) REFERENCES parameters (id)
                )
            ''')
            logger.info("Created timeseries table")
            
            # Create global_time table
            c.execute('''
                CREATE TABLE IF NOT EXISTS global_time (
                    id INTEGER PRIMARY KEY,
                    start_time REAL,
                    end_time REAL
                )
            ''')
            logger.info("Created global_time table")
            
            # Create time_segments table
            c.execute('''
                CREATE TABLE IF NOT EXISTS time_segments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    start REAL NOT NULL,
                    end REAL NOT NULL
                )
            ''')
            logger.info("Created time_segments table")
            
            # Create chart_layout table for storing chart information
            c.execute('''
                CREATE TABLE IF NOT EXISTS chart_layout (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chart_id TEXT NOT NULL,
                    chart_order INTEGER NOT NULL,
                    parameters TEXT,  -- JSON string of parameter names
                    scale_info TEXT,  -- JSON string of scale information
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            ''')
            logger.info("Created chart_layout table")
            
            # Verify tables were created
            c.execute("SELECT name FROM sqlite_master WHERE type='table'")
            tables = c.fetchall()
            table_names = [table[0] for table in tables]
            logger.info(f"Created tables: {table_names}")
            
            if 'parameters' not in table_names or 'timeseries' not in table_names:
                raise Exception("Failed to create required tables")
            
            conn.commit()
            _db_initialized = True
            logger.info("Database initialization completed successfully")
            
        except Exception as e:
            logger.error(f"Error creating tables: {str(e)}")
            logger.error(traceback.format_exc())
            conn.rollback()
            raise
        
    except Exception as e:
        logger.error(f"Error initializing database: {str(e)}")
        logger.error(traceback.format_exc())
        if conn:
            conn.rollback()
        raise
    finally:
        if conn:
            conn.close()

def ensure_tables_exist(cursor):
    """
    Ensure that required tables exist in the database
    """
    try:
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
        tables = cursor.fetchall()
        table_names = [table[0] for table in tables]
        
        if 'parameters' not in table_names or 'timeseries' not in table_names:
            logger.info("Creating missing tables...")
            
            # Create parameters table
            cursor.execute('''
                CREATE TABLE IF NOT EXISTS parameters (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT UNIQUE NOT NULL
                )
            ''')
            
            # Create timeseries table
            cursor.execute('''
                CREATE TABLE IF NOT EXISTS timeseries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    parameter_id INTEGER,
                    level INTEGER,
                    time_data BLOB,
                    value_data BLOB,
                    FOREIGN KEY (parameter_id) REFERENCES parameters (id)
                )
            ''')
            
            # Create time_segments table
            cursor.execute('''
                CREATE TABLE IF NOT EXISTS time_segments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    start REAL NOT NULL,
                    end REAL NOT NULL
                )
            ''')
            
            logger.info("Tables created successfully")
            return True
            
        return True
    except Exception as e:
        logger.error(f"Error ensuring tables exist: {str(e)}")
        logger.error(traceback.format_exc())
        return False

def save_timeseries_data(param_name, time_data, value_data, level):
    if level != 0:
        raise ValueError('Only original level-0 data may be stored')
    from .storage import channel_writer
    with channel_writer(DB_PATH, param_name) as writer:
        writer.append(time_data, value_data)

def get_parameters():
    """
    Get list of all parameters
    """
    logger.info("Fetching parameters list")
    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # Ensure tables exist
        if not ensure_tables_exist(c):
            raise Exception("Failed to ensure tables exist")
        
        # Get all parameters
        c.execute('SELECT name FROM parameters')
        parameters = [row[0] for row in c.fetchall()]
        
        # Log the actual SQL query and results
        logger.info(f"SQL Query: SELECT name FROM parameters")
        logger.info(f"Found {len(parameters)} parameters: {parameters}")
        
        return parameters
    except Exception as e:
        logger.error(f"Error fetching parameters: {str(e)}")
        logger.error(traceback.format_exc())
        raise
    finally:
        if conn:
            conn.close()

def get_timeseries_data(parameter, start, end):
    from .storage import read_arrays, metadata
    t, y = read_arrays(DB_PATH, parameter, start, end)
    return {'time': t.tolist(), 'value': [float(v) if np.isfinite(v) else None for v in y],
            'metadata': metadata(DB_PATH, parameter), 'representation': 'raw'}

def debug_database():
    """
    Debug function to print database contents
    """
    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # Check tables
        c.execute("SELECT name FROM sqlite_master WHERE type='table'")
        tables = c.fetchall()
        logger.info(f"Database tables: {tables}")
        
        # Check parameters
        c.execute("SELECT * FROM parameters")
        parameters = c.fetchall()
        logger.info(f"Parameters table contents: {parameters}")
        
        # Check timeseries
        c.execute("SELECT parameter_id, level, COUNT(*) FROM timeseries GROUP BY parameter_id, level")
        timeseries = c.fetchall()
        logger.info(f"Timeseries table contents: {timeseries}")
        
    except Exception as e:
        logger.error(f"Error debugging database: {str(e)}")
        logger.error(traceback.format_exc())
    finally:
        if conn:
            conn.close()

def get_global_start_time():
    from .storage import metadata
    values = [metadata(DB_PATH, name)['start'] for name in get_parameters()]
    values = [value for value in values if value is not None]
    return min(values) if values else 0.0

def get_global_end_time():
    from .storage import metadata
    values = [metadata(DB_PATH, name)['end'] for name in get_parameters()]
    values = [value for value in values if value is not None]
    return max(values) if values else 0.0

def ensure_global_time_table():
    """global_time 테이블이 없으면 생성"""
    conn = sqlite3.connect(DB_PATH)
    try:
        c = conn.cursor()
        c.execute('''
            CREATE TABLE IF NOT EXISTS global_time (
                id INTEGER PRIMARY KEY,
                start_time REAL,
                end_time REAL
            )
        ''')
        conn.commit()
    finally:
        conn.close()

def set_global_time(start, end, time_basis='epoch'):
    if not np.isfinite(start) or not np.isfinite(end) or start > end:
        raise ValueError('Invalid global time range')
    ensure_global_time_table()
    with closing(sqlite3.connect(DB_PATH)) as conn, conn:
        cols = {row[1] for row in conn.execute('PRAGMA table_info(global_time)')}
        if 'time_basis' not in cols:
            conn.execute("ALTER TABLE global_time ADD COLUMN time_basis TEXT DEFAULT 'legacy'")
        conn.execute('INSERT OR REPLACE INTO global_time(id,start_time,end_time,time_basis) VALUES(1,?,?,?)',
                     (float(start),float(end),time_basis))

def get_global_time():
    """global_time 테이블에서 start, end를 반환. 없으면 (0.0, 0.0)"""
    ensure_global_time_table()
    conn = sqlite3.connect(DB_PATH)
    try:
        c = conn.cursor()
        c.execute('SELECT start_time, end_time FROM global_time WHERE id=1')
        row = c.fetchone()
        print('[DEBUG][get_global_time] row:', row)
        if row:
            return row[0], row[1]
        else:
            return 0.0, 0.0
    finally:
        conn.close()

def ensure_time_segments_table():
    """Ensure the time_segments table exists in the database."""
    conn = sqlite3.connect(DB_PATH)
    try:
        c = conn.cursor()
        c.execute('''
            CREATE TABLE IF NOT EXISTS time_segments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                start REAL NOT NULL,
                end REAL NOT NULL
            )
        ''')
        if 'color' not in {row[1] for row in c.execute('PRAGMA table_info(time_segments)')}:
            c.execute("ALTER TABLE time_segments ADD COLUMN color TEXT NOT NULL DEFAULT '#808080'")
        if 'chart_ids' not in {row[1] for row in c.execute('PRAGMA table_info(time_segments)')}:
            c.execute('ALTER TABLE time_segments ADD COLUMN chart_ids TEXT')
        for field in ('description','test_condition','irig_time'):
            if field not in {row[1] for row in c.execute('PRAGMA table_info(time_segments)')}:
                c.execute(f"ALTER TABLE time_segments ADD COLUMN {field} TEXT NOT NULL DEFAULT ''")
        conn.commit()
    finally:
        conn.close()

def save_time_segment(name, start, end, color='#808080', chart_ids=None, track_undo=False, description='', test_condition='', irig_time=''):
    import json
    if any(not isinstance(v,str) or len(v)>8192 for v in (description,test_condition,irig_time)):
        raise ValueError('Invalid Time Log metadata')
    if chart_ids is not None and (not isinstance(chart_ids, list) or not 1 <= len(chart_ids) <= 25 or any(not isinstance(x, str) or not x or len(x)>128 for x in chart_ids)):
        raise ValueError('Select valid chart IDs or All charts')
    scope = json.dumps(list(dict.fromkeys(chart_ids))) if chart_ids is not None else None
    if not isinstance(color, str) or len(color) != 7 or color[0] != '#' or any(ch not in '0123456789abcdefABCDEF' for ch in color[1:]):
        raise ValueError('Invalid Time Log color')
    if not np.isfinite(start) or not np.isfinite(end) or start >= end:
        raise ValueError('Invalid Time Log time range')
    """Save a time segment to the database."""
    ensure_time_segments_table()
    conn = sqlite3.connect(DB_PATH)
    try:
        c = conn.cursor()
        c.execute('''
            INSERT INTO time_segments (name, start, end, color, chart_ids, description, test_condition, irig_time)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ''', (name, start, end, color, scope, description, test_condition, irig_time))
        segment_id = c.lastrowid
        token = None
        if track_undo:
            from .undo import log_receipt
            token = log_receipt(conn, 'created_log', (segment_id, name, start, end, color, scope, description, test_condition, irig_time))
        conn.commit()
        return {'id': segment_id, 'undo_token': token}
    finally:
        conn.close()

def modify_time_segment(segment_id, name, start, end, color='#808080', chart_ids=None, track_undo=False, description='', test_condition='', irig_time=''):
    """Modify the existing row atomically and preserve an undo receipt."""
    import json
    if any(not isinstance(v,str) or len(v)>8192 for v in (description,test_condition,irig_time)):
        raise ValueError('Invalid Time Log metadata')
    if not isinstance(name,str) or not name.strip() or len(name)>2048:
        raise ValueError('Invalid Time Log name')
    if not np.isfinite(start) or not np.isfinite(end) or start>=end:
        raise ValueError('Invalid Time Log time range')
    if not isinstance(color,str) or len(color)!=7 or color[0]!='#' or any(ch not in '0123456789abcdefABCDEF' for ch in color[1:]):
        raise ValueError('Invalid Time Log color')
    if chart_ids is not None and (not isinstance(chart_ids,list) or not 1<=len(chart_ids)<=25 or any(not isinstance(x,str) or not x or len(x)>128 for x in chart_ids)):
        raise ValueError('Invalid chart selection')
    scope=json.dumps(list(dict.fromkeys(chart_ids))) if chart_ids is not None else None
    ensure_time_segments_table()
    with closing(sqlite3.connect(DB_PATH)) as conn,conn:
        conn.execute('BEGIN IMMEDIATE')
        old=conn.execute('SELECT id,name,start,end,color,chart_ids,description,test_condition,irig_time FROM time_segments WHERE id=?',(segment_id,)).fetchone()
        if old is None:return None
        new=(segment_id,name.strip(),float(start),float(end),color,scope,description,test_condition,irig_time)
        conn.execute('UPDATE time_segments SET name=?,start=?,end=?,color=?,chart_ids=?,description=?,test_condition=?,irig_time=? WHERE id=?',(*new[1:],segment_id))
        token=None
        if track_undo and old!=new:
            from .undo import log_receipt
            token=log_receipt(conn,'modified_log',[old,new])
        return dict(id=segment_id,undo_token=token)


def get_time_segments():
    """Fetch all time segments from the database."""
    ensure_time_segments_table()
    conn = sqlite3.connect(DB_PATH)
    try:
        c = conn.cursor()
        import json
        c.execute('SELECT id, name, start, end, color, chart_ids, description, test_condition, irig_time FROM time_segments ORDER BY id DESC')
        segments = c.fetchall()
        return [{'id': row[0], 'name': row[1], 'start': row[2], 'end': row[3], 'color': row[4], 'chart_ids': json.loads(row[5]) if row[5] is not None else None, 'log_id': row[1], 'description': row[6], 'test_condition': row[7], 'irig_time': row[8]} for row in segments]
    finally:
        conn.close()

def delete_time_segment(segment_id, track_undo=False):
    """Delete a time segment from the database by ID."""
    ensure_time_segments_table()
    conn = sqlite3.connect(DB_PATH)
    try:
        c = conn.cursor()
        conn.execute('BEGIN IMMEDIATE')
        row = c.execute('SELECT id,name,start,end,color,chart_ids,description,test_condition,irig_time FROM time_segments WHERE id=?',(segment_id,)).fetchone()
        if row is None:
            return False
        c.execute('DELETE FROM time_segments WHERE id = ?', (segment_id,))
        token = None
        if track_undo:
            from .undo import log_receipt
            token = log_receipt(conn, 'deleted_log', row)
        conn.commit()
        return {'undo_token': token} if track_undo else True
    finally:
        conn.close()

def clear_time_segments():
    """
    Clear all time segments from the database
    """
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # Ensure time_segments table exists
        ensure_time_segments_table()
        
        # Clear all time segments
        c.execute('DELETE FROM time_segments')
        conn.commit()
        logger.info("All time segments cleared successfully")
        
    except Exception as e:
        logger.error(f"Error clearing time segments: {str(e)}")
        logger.error(traceback.format_exc())
        raise
    finally:
        if conn:
            conn.close()

def _drop_application_tables():
    """Drop every application table without deleting the SQLite file itself."""
    conn = sqlite3.connect(DB_PATH, timeout=30.0)
    try:
        # Windows does not allow deleting an open SQLite file. An exclusive
        # transaction gives the upload reset the same clean-state semantics
        # while allowing this process to keep using the database path.
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("BEGIN EXCLUSIVE")
        table_names = [
            row[0]
            for row in conn.execute(
                """
                SELECT name
                FROM sqlite_master
                WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
                """
            )
        ]
        for table_name in table_names:
            quoted_name = table_name.replace('"', '""')
            conn.execute(f'DROP TABLE IF EXISTS "{quoted_name}"')
        conn.commit()

        # DROP releases pages for reuse but does not reduce the database file.
        # VACUUM rebuilds the now-empty file so a new upload does not inherit
        # the previous dataset's on-disk size.
        size_before_vacuum = os.path.getsize(DB_PATH)
        conn.execute("VACUUM")
        size_after_vacuum = os.path.getsize(DB_PATH)
        logger.info(
            "Dropped %d application tables and compacted the database "
            "from %d to %d bytes",
            len(table_names),
            size_before_vacuum,
            size_after_vacuum,
        )
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def reset_database():
    """Reset all persisted session data and recreate an empty database schema."""
    global _db_initialized

    with _database_reset_lock:
        try:
            logger.info("Resetting database contents completely...")
            ensure_data_directory()
            _db_initialized = False
            _drop_application_tables()
            init_db()

            # A reset must never silently retain parameters from the previous file.
            with closing(sqlite3.connect(DB_PATH)) as conn, conn:
                parameter_count = conn.execute(
                    "SELECT COUNT(*) FROM parameters"
                ).fetchone()[0]
            if parameter_count != 0:
                raise RuntimeError(
                    f"Database reset verification failed: "
                    f"{parameter_count} parameters remain"
                )

            logger.info("Database reset completed and verified")
            return True
        except Exception as e:
            logger.error(f"Error resetting database: {str(e)}")
            logger.error(traceback.format_exc())
            raise

def save_chart_layout(charts_info, db_path=None):
    """
    Save chart layout information to database
    charts_info: list of dictionaries containing chart information
    [
        {
            'chart_id': 'chart-123',
            'chart_order': 0,
            'parameters': ['param1', 'param2'],
            'scale_info': {
                'x': {'min': 0, 'max': 100},
                'y': {'min': -10, 'max': 10}
            }
        }
    ]
    """
    conn = None
    try:
        import json
        conn = sqlite3.connect(db_path or DB_PATH)
        c = conn.cursor()
        
        # Ensure chart_layout table exists
        c.execute('''
            CREATE TABLE IF NOT EXISTS chart_layout (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chart_id TEXT NOT NULL,
                chart_order INTEGER NOT NULL,
                parameters TEXT,  -- JSON string of parameter names
                scale_info TEXT,  -- JSON string of scale information
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        ''')
        
        # Clear existing chart layout data
        c.execute('DELETE FROM chart_layout')
        
        # Insert new chart layout data
        for chart_info in charts_info:
            parameters_json = json.dumps(chart_info.get('parameters', []))
            scale_info_json = json.dumps(chart_info.get('scale_info', {}))
            
            c.execute('''
                INSERT INTO chart_layout (chart_id, chart_order, parameters, scale_info)
                VALUES (?, ?, ?, ?)
            ''', (
                chart_info['chart_id'],
                chart_info['chart_order'],
                parameters_json,
                scale_info_json
            ))
        
        conn.commit()
        logger.info(f"Saved chart layout with {len(charts_info)} charts")
        
    except Exception as e:
        logger.error(f"Error saving chart layout: {str(e)}")
        logger.error(traceback.format_exc())
        if conn:
            conn.rollback()
        raise
    finally:
        if conn:
            conn.close()

def get_chart_layout():
    """
    Retrieve chart layout information from database
    Returns: list of dictionaries containing chart information
    """
    try:
        import json
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # Ensure chart_layout table exists
        c.execute('''
            CREATE TABLE IF NOT EXISTS chart_layout (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chart_id TEXT NOT NULL,
                chart_order INTEGER NOT NULL,
                parameters TEXT,  -- JSON string of parameter names
                scale_info TEXT,  -- JSON string of scale information
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        ''')
        
        # Get chart layout data
        c.execute('''
            SELECT chart_id, chart_order, parameters, scale_info
            FROM chart_layout
            ORDER BY chart_order
        ''')
        
        rows = c.fetchall()
        charts_info = []
        
        for row in rows:
            chart_id, chart_order, parameters_json, scale_info_json = row
            
            try:
                parameters = json.loads(parameters_json) if parameters_json else []
                scale_info = json.loads(scale_info_json) if scale_info_json else {}
            except json.JSONDecodeError as e:
                logger.warning(f"Error parsing JSON for chart {chart_id}: {str(e)}")
                parameters = []
                scale_info = {}
            
            charts_info.append({
                'chart_id': chart_id,
                'chart_order': chart_order,
                'parameters': parameters,
                'scale_info': scale_info
            })
        
        logger.info(f"Retrieved chart layout with {len(charts_info)} charts")
        return charts_info
        
    except Exception as e:
        logger.error(f"Error getting chart layout: {str(e)}")
        logger.error(traceback.format_exc())
        return []
    finally:
        if conn:
            conn.close()

def clear_chart_layout():
    """
    Clear all chart layout information
    """
    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()
        
        # Ensure chart_layout table exists
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS chart_layout (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chart_id TEXT NOT NULL,
                chart_order INTEGER NOT NULL,
                parameters TEXT,
                scale_info TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        ''')
        
        # Clear all chart layout data
        cursor.execute('DELETE FROM chart_layout')
        conn.commit()
        logger.info("Chart layout cleared successfully")
        
    except Exception as e:
        logger.error(f"Error clearing chart layout: {str(e)}")
        logger.error(traceback.format_exc())
        if conn:
            conn.rollback()
        raise
    finally:
        if conn:
            conn.close()

# Configuration 관련 함수들
def ensure_parameter_config_table():
    """
    Ensure that parameter_config table exists in the database
    """
    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()
        
        # 기존 테이블이 있는지 확인
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='parameter_config'")
        table_exists = cursor.fetchone()
        
        if table_exists:
            # 기존 테이블의 컬럼 구조 확인
            cursor.execute("PRAGMA table_info(parameter_config)")
            columns = [col[1] for col in cursor.fetchall()]
            
            # 새로운 컬럼들이 없는 경우 마이그레이션 수행
            if 'line1' not in columns:
                logger.info("Migrating parameter_config table to new schema...")
                
                # 임시 테이블 생성
                cursor.execute('''
                    CREATE TABLE parameter_config_new (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        parameter_name TEXT NOT NULL,
                        description TEXT,
                        type TEXT DEFAULT 'Raw',
                        formula TEXT,
                        custom_py TEXT,
                        lo REAL,
                        hi REAL,
                        line1 REAL,
                        line1_color TEXT DEFAULT '#FF0000',
                        line2 REAL,
                        line2_color TEXT DEFAULT '#00FF00',
                        line3 REAL,
                        line3_color TEXT DEFAULT '#0000FF',
                        line4 REAL,
                        line4_color TEXT DEFAULT '#FFFF00',
                        line5 REAL,
                        line5_color TEXT DEFAULT '#FF00FF',
                        line6 REAL,
                        line6_color TEXT DEFAULT '#00FFFF',
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                ''')
                
                # 기존 데이터를 새 테이블로 복사 (기존 limit_line_hi, limit_line_lo를 line1, line2로 매핑)
                cursor.execute('''
                    INSERT INTO parameter_config_new 
                    (parameter_name, description, type, formula, custom_py, lo, hi, line1, line1_color, line2, line2_color, line3, line3_color, line4, line4_color, line5, line5_color, line6, line6_color)
                    SELECT 
                        parameter_name, description, type, formula, custom_py, lo, hi,
                        limit_line_hi, '#FF0000', limit_line_lo, '#00FF00',
                        NULL, '#0000FF', NULL, '#FFFF00', NULL, '#FF00FF', NULL, '#00FFFF'
                    FROM parameter_config
                ''')
                
                # 기존 테이블 삭제
                cursor.execute('DROP TABLE parameter_config')
                
                # 새 테이블 이름 변경
                cursor.execute('ALTER TABLE parameter_config_new RENAME TO parameter_config')
                
                logger.info("Parameter config table migration completed")
        else:
            # 새 테이블 생성
            cursor.execute('''
                CREATE TABLE parameter_config (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    parameter_name TEXT NOT NULL,
                    description TEXT,
                    type TEXT DEFAULT 'Raw',
                    formula TEXT,
                    custom_py TEXT,
                    lo REAL,
                    hi REAL,
                    line1 REAL,
                    line1_color TEXT DEFAULT '#FF0000',
                    line2 REAL,
                    line2_color TEXT DEFAULT '#00FF00',
                    line3 REAL,
                    line3_color TEXT DEFAULT '#0000FF',
                    line4 REAL,
                    line4_color TEXT DEFAULT '#FFFF00',
                    line5 REAL,
                    line5_color TEXT DEFAULT '#FF00FF',
                    line6 REAL,
                    line6_color TEXT DEFAULT '#00FFFF',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            ''')
        
        columns = {row[1] for row in cursor.execute('PRAGMA table_info(parameter_config)')}
        if 'custom_py_content' not in columns:
            cursor.execute("ALTER TABLE parameter_config ADD COLUMN custom_py_content TEXT DEFAULT ''")

        conn.commit()
        logger.info("Parameter config table ensured")
        
    except Exception as e:
        logger.error(f"Error ensuring parameter config table: {str(e)}")
        logger.error(traceback.format_exc())
        if conn:
            conn.rollback()
        raise
    finally:
        if conn:
            conn.close()

def save_parameter_config(config_data):
    """
    Save parameter configuration data
    """
    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()
        
        # Ensure table exists
        ensure_parameter_config_table()
        
        # Clear existing data
        cursor.execute('DELETE FROM parameter_config')
        
        # Insert new data.  Include the script body in the same statement so
        # the row cannot be associated with the wrong ``last_insert_rowid``
        # when another connection writes concurrently.
        for config in config_data:
            cursor.execute('''
                INSERT INTO parameter_config 
                (parameter_name, description, type, formula, custom_py, custom_py_content,
                 lo, hi, line1, line1_color, line2, line2_color, line3, line3_color,
                 line4, line4_color, line5, line5_color, line6, line6_color)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                config.get('parameter_name', ''),
                config.get('description', ''),
                config.get('type', 'Raw'),
                config.get('formula', ''),
                config.get('custom_py', ''),
                config.get('custom_py_content', ''),
                config.get('lo', None),
                config.get('hi', None),
                config.get('line1', None),
                config.get('line1_color', '#FF0000'),
                config.get('line2', None),
                config.get('line2_color', '#00FF00'),
                config.get('line3', None),
                config.get('line3_color', '#0000FF'),
                config.get('line4', None),
                config.get('line4_color', '#FFFF00'),
                config.get('line5', None),
                config.get('line5_color', '#FF00FF'),
                config.get('line6', None),
                config.get('line6_color', '#00FFFF')
            ))

        conn.commit()
        logger.info(f"Saved {len(config_data)} parameter configurations")
        
    except Exception as e:
        logger.error(f"Error saving parameter config: {str(e)}")
        logger.error(traceback.format_exc())
        if conn:
            conn.rollback()
        raise
    finally:
        if conn:
            conn.close()

def load_parameter_config():
    """
    Load parameter configuration data
    """
    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()
        
        # Check if table exists
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='parameter_config'")
        if not cursor.fetchone():
            return []
        
        ensure_parameter_config_table()
        # Load configuration data
        cursor.execute('''
            SELECT parameter_name, description, type, formula, custom_py, lo, hi, line1, line1_color, line2, line2_color, line3, line3_color, line4, line4_color, line5, line5_color, line6, line6_color, custom_py_content
            FROM parameter_config
            ORDER BY parameter_name
        ''')
        
        rows = cursor.fetchall()
        config_data = []
        
        for row in rows:
            config_data.append({
                'parameter_name': row[0],
                'description': row[1] or '',
                'type': row[2] or 'Raw',
                'formula': row[3] or '',
                'custom_py': row[4] or '',
                'lo': row[5] if row[5] is not None else '',
                'hi': row[6] if row[6] is not None else '',
                'line1': row[7] if row[7] is not None else '',
                'line1_color': row[8] if row[8] is not None else '#FF0000',
                'line2': row[9] if row[9] is not None else '',
                'line2_color': row[10] if row[10] is not None else '#00FF00',
                'line3': row[11] if row[11] is not None else '',
                'line3_color': row[12] if row[12] is not None else '#0000FF',
                'line4': row[13] if row[13] is not None else '',
                'line4_color': row[14] if row[14] is not None else '#FFFF00',
                'line5': row[15] if row[15] is not None else '',
                'line5_color': row[16] if row[16] is not None else '#FF00FF',
                'line6': row[17] if row[17] is not None else '',
                'line6_color': row[18] if row[18] is not None else '#00FFFF',
                'custom_py_content': row[19] or ''
            })
        
        logger.info(f"Loaded {len(config_data)} parameter configurations")
        return config_data
        
    except Exception as e:
        logger.error(f"Error loading parameter config: {str(e)}")
        logger.error(traceback.format_exc())
        return []
    finally:
        if conn:
            conn.close() 
