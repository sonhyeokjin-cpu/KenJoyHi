"""Pure analysis jobs used by both HTTP and background-worker routes."""
import numpy as np

from .db import DB_PATH, get_timeseries_data, save_timeseries_data, get_parameters
from .derived import execute_derived_parameter
from .storage import channel_writer, iter_chunks
from .filters import (apply_bandpass_filter, apply_lowpass_filter,
                      apply_moving_average, apply_rms, get_filter_info, rms_settings, moving_rms)


def _raw_channel(name, start=-np.inf, end=np.inf):
    data = get_timeseries_data(name, start, end)
    time = np.asarray(data.get('time', []), dtype=np.float64)
    values = np.asarray(data.get('value', []), dtype=np.float64)
    if time.size != values.size or time.size == 0:
        raise ValueError(f'No valid data for parameter: {name}')
    return time, values


def _sampling_frequency(time):
    dt = np.diff(time)
    dt = dt[np.isfinite(dt) & (dt > 0)]
    if not dt.size:
        raise ValueError('Time axis must contain increasing samples')
    return 1.0 / float(np.median(dt))


def align_values(reference_time, source_time, source_values, policy='linear', max_gap=None):
    """Align a source channel to reference timestamps with an explicit policy."""
    if policy not in ('linear', 'nearest', 'hold-last'):
        raise ValueError('alignment must be linear, nearest, or hold-last')
    finite = np.isfinite(source_time) & np.isfinite(source_values)
    source_time, source_values = source_time[finite], source_values[finite]
    if source_time.size < 1:
        return np.full(reference_time.shape, np.nan)
    right = np.searchsorted(source_time, reference_time, side='left')
    left = np.maximum(right - 1, 0)
    right_clip = np.minimum(right, source_time.size - 1)
    outside = (reference_time < source_time[0]) | (reference_time > source_time[-1])
    if policy == 'nearest':
        choose_right = np.abs(source_time[right_clip] - reference_time) < np.abs(reference_time - source_time[left])
        index = np.where(choose_right, right_clip, left)
        result = source_values[index].astype(float, copy=True)
    elif policy == 'hold-last':
        hold_index = np.clip(np.searchsorted(source_time, reference_time, side='right') - 1,
                             0, source_time.size - 1)
        result = source_values[hold_index].astype(float, copy=True)
    else:
        result = np.interp(reference_time, source_time, source_values)
    result[outside] = np.nan
    if max_gap is not None and np.isfinite(max_gap) and max_gap > 0:
        distance = np.minimum(np.abs(reference_time - source_time[left]),
                              np.abs(source_time[right_clip] - reference_time))
        result[distance > max_gap] = np.nan
    return result


def save_analysis_channel(payload, name, time, values, recipe=None):
    """Persist recipe provenance with the samples in the same transaction."""
    tracked = payload.get('track_undo') is True
    if not tracked and recipe is None:
        save_timeseries_data(name, time, values, 0)
        return {}
    import secrets
    token = secrets.token_urlsafe(32) if tracked else None
    with channel_writer(DB_PATH, name, undo_token=token, recipe=recipe) as writer:
        writer.append(time, values)
    return {'undo_token': token} if token else {}


def filter_channel(payload):
    parameter = payload.get('parameter')
    filter_type = payload.get('filter_type')
    params = payload.get('params') or {}
    if not parameter or not filter_type:
        raise ValueError('parameter and filter_type are required')
    if filter_type == 'rms':
        normalized,_ = rms_settings(params)
        bounds = normalized.get('range_us')
        start,end = (bounds[0]/1e6,bounds[1]/1e6) if bounds else (-np.inf,np.inf)
        time,values = _raw_channel(parameter,start,end)
        filtered,normalized,suffix,info = moving_rms(time,values,normalized)
        name = parameter+'_'+suffix
        recipe = dict(kind='filter',output=name,parameter=parameter,filter_type='rms',params=normalized)
        receipt = save_analysis_channel(payload,name,time,filtered,recipe)
        return {**receipt,'parameter':name,'filter_info':{'type':'rms','parameters':normalized,**info},'refresh_parameters':True}
    time, values = _raw_channel(parameter)
    finite = np.isfinite(time) & np.isfinite(values)
    time, values = time[finite], values[finite]
    if time.size < 2:
        raise ValueError('At least two finite samples are required')
    sampling_freq = _sampling_frequency(time)
    if filter_type == 'lpf':
        filtered = apply_lowpass_filter(values, params['cutoff_freq'], params['order'], sampling_freq)
        name = f"{parameter}_LPF_{params['cutoff_freq']}Hz_{params['order']}order"
    elif filter_type == 'bpf':
        filtered = apply_bandpass_filter(values, params['low_freq'], params['high_freq'],
                                         params['order'], sampling_freq)
        name = f"{parameter}_BPF_{params['low_freq']}_{params['high_freq']}Hz_{params['order']}order"
    elif filter_type == 'ma':
        filtered = apply_moving_average(values, params['window_size'], sampling_freq)
        name = f"{parameter}_MA_{params['window_size']}window"
    elif filter_type == 'rms':
        filtered = apply_rms(values, params['window_size'], sampling_freq)
        name = f"{parameter}_RMS_{params['window_size']}window"
    else:
        raise ValueError(f'Unknown filter type: {filter_type}')
    info = get_filter_info(filter_type, {**params, 'time_data': time.tolist()})
    recipe = dict(kind='filter',output=name,parameter=parameter,filter_type=filter_type,params=params)
    receipt = save_analysis_channel(payload, name, time, np.asarray(filtered, dtype=np.float64), recipe)
    return {**receipt, 'parameter': name, 'filter_info': {'type': filter_type,
            'parameters': params, **info}, 'refresh_parameters': True}


def derived_channel(payload):
    name, code = payload.get('name'), payload.get('code')
    parameters = payload.get('parameters') or []
    policy = payload.get('alignment', 'linear')
    max_gap = payload.get('max_gap')
    if payload.get('infer_parameters') is True:
        from .configuration import referenced_channels
        parameters = referenced_channels(code or '', get_parameters())
        if name in parameters:
            raise ValueError('A derived parameter cannot reference itself.')
    if not name or not code or not parameters:
        raise ValueError('name, code, and at least one input channel are required')
    reference_time = None
    values_by_name = {}
    for parameter in parameters:
        time, values = _raw_channel(parameter)
        if reference_time is None:
            reference_time = time
            values_by_name[parameter] = values
        else:
            values_by_name[parameter] = align_values(reference_time, time, values,
                                                     policy, max_gap)
    result = execute_derived_parameter(code, values_by_name)
    recipe = dict(kind='derived',output=name,code=code,inputs=list(parameters),alignment=policy)
    if max_gap is not None:
        recipe['max_gap']=float(max_gap)
    receipt = save_analysis_channel(payload, name, reference_time, result, recipe)
    return {**receipt, 'message': 'Derived parameter created successfully', 'parameter': name,
            'alignment': policy, 'inputs': list(parameters)}


UNIT_DEFINITIONS = {
    'length': {
        'mm': (0.001, 0.0), 'cm': (0.01, 0.0), 'm': (1.0, 0.0),
        'km': (1000.0, 0.0), 'ft': (0.3048, 0.0), 'in': (0.0254, 0.0),
        'mile': (1609.344, 0.0),
    },
    'speed': {
        'm/s': (1.0, 0.0), 'm/h': (1.0 / 3600.0, 0.0),
        'km/s': (1000.0, 0.0), 'km/h': (1000.0 / 3600.0, 0.0),
        'in/s': (0.0254, 0.0), 'in/h': (0.0254 / 3600.0, 0.0),
        'ft/s': (0.3048, 0.0), 'ft/h': (0.3048 / 3600.0, 0.0),
        'mi/s': (1609.344, 0.0), 'mi/h': (1609.344 / 3600.0, 0.0),
        'knot': (1852.0 / 3600.0, 0.0), 'mach': (340.29, 0.0),
    },
    'temperature': {
        '℃': (1.0, 0.0), '℉': (5.0 / 9.0, -32.0 * 5.0 / 9.0),
    },
    'pressure': {
        'atm': (101325.0, 0.0), 'Pa': (1.0, 0.0), 'hPa': (100.0, 0.0),
        'kPa': (1000.0, 0.0), 'MPa': (1_000_000.0, 0.0),
        'mb': (100.0, 0.0), 'bar': (100000.0, 0.0),
        'psi': (6894.757293168, 0.0), 'inchHg': (3386.389, 0.0),
    },
    'mass': {
        'mg': (1e-6, 0.0), 'g': (0.001, 0.0), 'kg': (1.0, 0.0),
        'oz': (0.028349523125, 0.0), 'lb': (0.45359237, 0.0),
    },
}


def unit_convert_channel(payload):
    source = str(payload.get('parameter') or '').strip()
    target = str(payload.get('name') or '').strip()
    quantity = payload.get('quantity')
    source_unit = payload.get('source_unit')
    target_unit = payload.get('target_unit')
    if not source or not target:
        raise ValueError('parameter and name are required')
    if source == target:
        raise ValueError('The converted parameter name must differ from the source')
    units = UNIT_DEFINITIONS.get(quantity)
    if not units or source_unit not in units or target_unit not in units:
        raise ValueError('Unsupported quantity or unit')
    if source_unit == target_unit:
        raise ValueError('Source and target units must differ')

    source_scale, source_offset = units[source_unit]
    target_scale, target_offset = units[target_unit]
    converted_count = 0
    import secrets
    token = secrets.token_urlsafe(32) if payload.get('track_undo') is True else None
    with channel_writer(DB_PATH, target, undo_token=token) as writer:
        for time, values in iter_chunks(DB_PATH, source):
            base_values = np.asarray(values, dtype=np.float64) * source_scale + source_offset
            converted = (base_values - target_offset) / target_scale
            writer.append(time, converted)
            converted_count += len(time)
    return {
        'message': 'Unit conversion completed', 'parameter': target,
        'source_parameter': source, 'quantity': quantity,
        'source_unit': source_unit, 'target_unit': target_unit,
        'sample_count': converted_count, 'refresh_parameters': True,
        **({'undo_token': token} if token else {}),
    }


def fft_channel(payload):
    parameter = payload.get('parameter')
    start = float(payload.get('start', -np.inf))
    end = float(payload.get('end', np.inf))
    if not parameter:
        raise ValueError('parameter is required')
    time, values = _raw_channel(parameter, start, end)
    finite = np.isfinite(time) & np.isfinite(values)
    time, values = time[finite], values[finite]
    if time.size < 4:
        raise ValueError('At least four finite samples are required for FFT')
    dt = np.diff(time)
    median_dt = float(np.median(dt))
    if median_dt <= 0 or np.any(np.abs(dt - median_dt) > median_dt * 0.01):
        raise ValueError('FFT 분석 오류: 샘플링 간격 오차가 1%를 초과했습니다. 등간격 샘플링 구간을 선택하거나 구간을 좁혀 다시 시도하세요.')
    count = min(values.size, 262_144)
    size = 1 << int(np.floor(np.log2(count)))
    dc_mean = float(np.mean(values[:size]))
    used_start, used_end = float(time[0]), float(time[size - 1])
    available_count = int(values.size)
    values = values[:size] - dc_mean
    spectrum = np.fft.rfft(values * np.hanning(size))
    frequency = np.fft.rfftfreq(size, median_dt)
    magnitude = 2.0 * np.abs(spectrum) / size
    return {'parameter': parameter, 'sample_count': size,
            'frequencies': frequency.tolist(), 'magnitudes': magnitude.tolist(),
            'available_sample_count': available_count, 'used_start': used_start, 'used_end': used_end,
            'sampling_frequency': 1.0 / median_dt, 'frequency_resolution': float(frequency[1]),
            'dc_mean': dc_mean, 'window': 'Hann', 'mean_removed': True,
            'normalization': '2*abs(rfft)/N (existing WaveLab magnitude; no coherent-gain correction)'}
