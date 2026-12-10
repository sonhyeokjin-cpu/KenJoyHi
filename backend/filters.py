import numpy as np
from scipy import signal
import pandas as pd

def apply_lowpass_filter(data, cutoff_freq, order, sampling_freq):
    """
    Apply Butterworth low-pass filter to the data
    
    Args:
        data (numpy.ndarray): Input data
        cutoff_freq (float): Cutoff frequency in Hz
        order (int): Filter order
        sampling_freq (float): Sampling frequency in Hz
    
    Returns:
        numpy.ndarray: Filtered data
    """
    # 입력 데이터 검증
    data = _validate_filter_input(data, cutoff_freq, order, sampling_freq)
    sos = signal.butter(order, cutoff_freq, btype='low', fs=sampling_freq,
                        output='sos')
    return signal.sosfilt(sos, data)

def apply_bandpass_filter(data, low_freq, high_freq, order, sampling_freq):
    """
    Apply Butterworth band-pass filter to the data
    
    Args:
        data (numpy.ndarray): Input data
        low_freq (float): Lower cutoff frequency in Hz
        high_freq (float): Upper cutoff frequency in Hz
        order (int): Filter order
        sampling_freq (float): Sampling frequency in Hz
    
    Returns:
        numpy.ndarray: Filtered data
    """
    # 입력 데이터 검증
    data = _validate_filter_input(data, (low_freq, high_freq), order, sampling_freq)
    if not 0 < low_freq < high_freq < sampling_freq / 2:
        raise ValueError("0 < low_freq < high_freq < Nyquist is required")
    sos = signal.butter(order, (low_freq, high_freq), btype='band',
                        fs=sampling_freq, output='sos')
    return signal.sosfilt(sos, data)


def _validate_filter_input(data, cutoff, order, sampling_freq):
    data = np.asarray(data, dtype=np.float64)
    if data.ndim != 1 or data.size == 0:
        raise ValueError("Input data must be a non-empty one-dimensional array")
    if not np.isfinite(data).all():
        raise ValueError("Filter input contains non-finite values")
    if int(order) != order or order < 1:
        raise ValueError("Filter order must be a positive integer")
    if not np.isfinite(sampling_freq) or sampling_freq <= 0:
        raise ValueError("Sampling frequency must be positive")
    if isinstance(cutoff, tuple):
        if not 0 < cutoff[0] < cutoff[1] < sampling_freq / 2:
            raise ValueError("Cutoff frequencies must lie below Nyquist")
    elif not 0 < cutoff < sampling_freq / 2:
        raise ValueError("Cutoff frequency must lie below Nyquist")
    return data

def apply_moving_average(data, window_size, sampling_freq):
    """
    Apply moving average filter to the data
    
    Args:
        data (numpy.ndarray): Input data
        window_size (int): Window size in samples
        sampling_freq (float): Sampling frequency in Hz
    
    Returns:
        numpy.ndarray: Filtered data
    """
    # 입력 데이터 검증
    data = np.asarray(data, dtype=np.float64)
    window_size = int(window_size)
    if data.ndim != 1 or data.size == 0 or window_size < 1:
        raise ValueError("Data must be non-empty 1-D and window_size positive")
    
    # 데이터 스케일 검증
    data_mean = np.mean(data)
    data_std = np.std(data)
    print(f"Input data stats: mean={data_mean}, std={data_std}")
    
    # 이동평균 필터 계수 계산
    b = np.ones(window_size, dtype=np.float64) / window_size
    a = np.array([1.0])
    
    # 필터 응답 확인
    w, h = signal.freqz(b, a, worN=1024)
    freq = w * sampling_freq / (2 * np.pi)
    
    # DC 게인 확인
    dc_gain = np.abs(h[0])
    print(f"DC gain: {dc_gain}")
    
    # 필터 적용
    filtered_data = signal.lfilter(b, a, data)
    
    # 출력 데이터 스케일 검증
    filtered_mean = np.mean(filtered_data)
    filtered_std = np.std(filtered_data)
    print(f"Filtered data stats: mean={filtered_mean}, std={filtered_std}")
    
    # 데이터 스케일 비교
    scale_ratio = filtered_std / data_std if data_std != 0 else 0
    print(f"Data scale ratio (filtered/original): {scale_ratio}")
    
    return filtered_data

def apply_rms(data, window_size, sampling_freq):
    """
    Apply RMS filter to the data.
    
    Args:
        data (numpy.ndarray): Input data.
        window_size (int): The size of the window.
        sampling_freq (float): Sampling frequency in Hz (for consistency, not used).
        
    Returns:
        numpy.ndarray: Filtered data.
    """
    data = np.asarray(data, dtype=np.float64)
    window_size = int(window_size)
    if data.ndim != 1 or data.size == 0 or window_size <= 0:
        raise ValueError("Window size must be positive.")
    # Cumulative sums avoid pandas' per-window Python callback and define the
    # initial partial windows consistently (as in the moving average).
    squares = np.square(data)
    cumulative = np.cumsum(np.r_[0.0, squares])
    counts = np.minimum(np.arange(1, data.size + 1), window_size)
    sums = cumulative[1:] - cumulative[np.maximum(0, np.arange(data.size) + 1 - window_size)]
    return np.sqrt(sums / counts)

def rms_settings(params):
    """Canonical versioned settings; old sample-only recipes retain their names."""
    if not isinstance(params, dict):
        raise ValueError('Invalid RMS parameters')
    def integer(value, lo, hi):
        if type(value) is not int or not lo <= value <= hi:
            raise ValueError('Invalid RMS integer setting')
        return value
    if 'rms_version' not in params:
        n = integer(params.get('window_size'), 1, 1000000)
        return dict(window_size=n), 'RMS_'+str(n)+'window'
    if type(params['rms_version']) is not int or params['rms_version'] != 2:
        raise ValueError('Unsupported RMS recipe version')
    unit, mode, align = (params.get(k) for k in ('window_unit','rms_mode','alignment'))
    full = params.get('require_full')
    if unit not in ('seconds','samples') or mode not in ('total','ac') or align not in ('centered','trailing') or type(full) is not bool:
        raise ValueError('Invalid RMS settings')
    p = dict(rms_version=2, window_unit=unit, rms_mode=mode, alignment=align, require_full=full)
    if unit == 'seconds':
        p['window_us'] = integer(params.get('window_us'), 1, 86400000000)
        label = str(p['window_us'])+'us'
    else:
        p['window_size'] = integer(params.get('window_size'), 1, 1000000)
        label = str(p['window_size'])+'samples'
    suffix = ('ACRMS' if mode == 'ac' else 'RMS')+'_'+label+'_'+('CENTER' if align == 'centered' else 'TRAIL')+'_'+('FULL' if full else 'PARTIAL')
    if 'range_us' in params:
        bounds = params['range_us']
        if not isinstance(bounds, list) or len(bounds) != 2:
            raise ValueError('Invalid RMS range')
        a,b = [integer(x,-9007199254740991,9007199254740991) for x in bounds]
        if a >= b:
            raise ValueError('Invalid RMS range')
        p['range_us'] = [a,b]
        suffix += '_'+str(a)+'_'+str(b)+'us'
    return p,suffix


def moving_rms(time, data, params):
    """Gap-aware sample RMS. Nonuniform sampling is not silently resampled."""
    p,suffix = rms_settings(params)
    time = np.asarray(time, dtype=np.float64)
    data = np.asarray(data, dtype=np.float64)
    if time.ndim != 1 or data.shape != time.shape or time.size < 2 or not np.isfinite(time).all():
        raise ValueError('RMS requires at least two finite, ordered timestamps')
    dt = np.diff(time)
    if np.any(dt <= 0):
        raise ValueError('RMS timestamps must be strictly increasing')
    nominal = float(np.median(dt))
    fs = 1.0 / nominal
    if not np.isfinite(fs) or fs <= 0:
        raise ValueError('Invalid RMS sample rate')
    gaps = dt > 1.5*nominal
    if np.any((~gaps) & (np.abs(dt-nominal) > .01*nominal + 1e-12)):
        raise ValueError('RMS requires uniform sampling (1% interval tolerance); inspect or explicitly resample this channel')
    n = int(np.floor(p['window_us']*1e-6*fs+.5)) if p.get('window_unit') == 'seconds' else p['window_size']
    if not 1 <= n <= 1000000:
        raise ValueError('RMS window must resolve to 1–1,000,000 samples')
    ac = p.get('rms_mode') == 'ac'
    centered = p.get('alignment') == 'centered'
    full = p.get('require_full',False)
    if ac and n < 2:
        raise ValueError('AC RMS requires at least two samples per window')
    left = (n-1)//2 if centered else n-1
    right = n-1-left
    finite = np.isfinite(data)
    # Split at missing values and timestamp discontinuities, retaining original timestamps.
    starts = np.flatnonzero(finite & np.r_[True, (~finite[:-1]) | gaps])
    ends = np.flatnonzero(finite & np.r_[(~finite[1:]) | gaps, True])+1
    out = np.full(data.shape,np.nan)
    # Bounded overlapping blocks reduce cancellation and avoid a recording-length prefix.
    for a,b in zip(starts,ends):
        if full and b-a < n:
            continue
        step = max(65536,n)
        for i in range(int(a),int(b),step):
            j = min(i+step,b)
            idx = np.arange(i,j)
            lo = np.maximum(a,idx-left)
            hi = np.minimum(b,idx+right+1)
            count = hi-lo
            ok = (count==n) if full else (count >= (2 if ac else 1))
            if not ok.any():
                continue
            start,stop = int(lo.min()),int(hi.max())
            raw = data[start:stop]
            # Scale before squaring to avoid overflow; center AC around a local reference.
            scale = float(np.max(np.abs(raw)))
            if scale == 0:
                out[idx[ok]] = 0
                continue
            # Subtract before scaling when safe to retain tiny ripple on large DC.
            if ac:
                ref = float(raw[0])
                with np.errstate(over='ignore',invalid='ignore'):
                    shifted = raw-ref
                z = shifted/scale if np.isfinite(shifted).all() else raw/scale-ref/scale
            else:
                z = raw/scale
            l,h = lo-start,hi-start
            sq = np.r_[0.,np.cumsum(z*z,dtype=np.float64)]
            mean2 = (sq[h]-sq[l])/count
            var = mean2
            if ac:
                sums = np.r_[0.,np.cumsum(z,dtype=np.float64)]
                mean = (sums[h]-sums[l])/count
                var = mean2-mean*mean
            # Prefix cancellation in low-energy windows: recompute affected windows directly.
            tol = 32*np.finfo(float).eps*(np.abs(sq[h])+np.abs(sq[l]))/count
            suspect = ok & (var <= tol) & ((sq[h]!=0) | (sq[l]!=0))
            for k in np.flatnonzero(suspect):
                w = z[l[k]:h[k]]
                if ac:
                    w = w-w[0]
                    w = w-np.mean(w)
                var[k] = np.mean(w*w)
            result = np.sqrt(np.maximum(var,0))*scale
            out[idx[ok]] = result[ok]
    if not np.isfinite(out).any():
        raise ValueError('No valid RMS window; reduce window size or inspect data gaps')
    info = dict(sampling_rate=fs,window_samples=n,window_seconds=n/fs,
                sample_span_seconds=(n-1)/fs,valid_count=int(np.isfinite(out).sum()),
                invalid_count=int(np.isnan(out).sum()),gap_count=int(gaps.sum()),
                missing_input_count=int((~finite).sum()))
    mode = 'AC RMS (local mean removed)' if ac else 'Total RMS (DC included)'
    alignment = 'Centered' if centered else 'Trailing'
    center_note = ('; even N: center is +0.5 sample from output timestamp' if centered and n%2==0 else '')
    formula = 'sqrt(mean((x - mean(x))^2))' if ac else 'sqrt(mean(x^2))'
    description = (f'{mode}\nSampling rate (median dt): {fs:.6g} Hz\nWindow: {n} samples / {n/fs:.6g} s (sample span {(n-1)/fs:.6g} s)\n'
                   f'Alignment: {alignment}{center_note}\n'
                   f'Full windows required: {full}\n'
                   f'Range: {time[0]:.6f} – {time[-1]:.6f} s\n'
                   f'Gaps: {info["gap_count"]}; missing input: {info["missing_input_count"]}; invalid output: {info["invalid_count"]}\n'
                   'Nonlinear operation: no single linear frequency response. Gap threshold 1.5 × median interval; other interval deviations >1% rejected.')
    if not centered:
        description += f'\nWindow-center offset: {(n-1)/(2*fs)*1000:.6g} ms (not a universal RMS delay)'
    return out,p,suffix,dict(formula=formula,description=description,frequency_response=None,**info)


def get_filter_info(filter_type, params):
    """
    Generate filter information dictionary
    
    Args:
        filter_type (str): Type of filter ('lpf', 'bpf', or 'ma')
        params (dict): Filter parameters
    
    Returns:
        dict: Filter information including formula and description
    """
    # Calculate sampling frequency from time data
    time_data = params.get('time_data', [])
    if len(time_data) >= 2:
        dt = np.diff(np.asarray(time_data, dtype=float))
        dt = dt[np.isfinite(dt) & (dt > 0)]
        sampling_freq = 1.0 / float(np.median(dt)) if dt.size else 512.0
    else:
        sampling_freq = 512.0  # 기본값
    
    if filter_type == 'lpf':
        # Calculate filter coefficients
        nyquist = sampling_freq / 2
        normal_cutoff = params['cutoff_freq'] / nyquist
        b, a = signal.butter(params['order'], normal_cutoff, btype='low', analog=False)
        
        # Calculate frequency response
        w, h = signal.freqz(b, a, worN=1024)
        freq = w * sampling_freq / (2 * np.pi)
        magnitude = 20 * np.log10(np.abs(h))
        phase = np.unwrap(np.angle(h)) * 180 / np.pi
        
        # Calculate group delay for frequencies below cutoff frequency
        _, gd = signal.group_delay((b, a), w=w)
        
        # Patch: Remove non-finite values for JSON serialization (apply to gd too)
        finite_mask = np.isfinite(freq) & np.isfinite(magnitude) & np.isfinite(phase) & np.isfinite(gd)
        freq = freq[finite_mask]
        magnitude = magnitude[finite_mask]
        phase = phase[finite_mask]
        gd = gd[finite_mask]
        
        cutoff_mask = freq <= params['cutoff_freq']
        avg_delay = np.mean(gd[cutoff_mask]) / sampling_freq  # Convert to seconds
        
        # Format coefficients for display
        b_str = ', '.join([f'{x:.8f}' for x in b])
        a_str = ', '.join([f'{x:.8f}' for x in a])
        
        return {
            'formula': f"""차분 방정식:\ny[n] = {b[0]:.8f}x[n] + {b[1]:.8f}x[n-1] + ... + {b[-1]:.8f}x[n-{len(b)-1}] - {a[1]:.8f}y[n-1] - ... - {a[-1]:.8f}y[n-{len(a)-1}]""",
            'description': f"""필터 형식: IIR, Butterworth\n필터 타입: 저역통과(Low-pass)\n필터 차수: {params['order']}차 ({params['order']}th-order)\n샘플링 주파수: {sampling_freq:.2f}Hz\n차단 주파수: {params['cutoff_freq']}Hz\n예상 지연시간 (차단주파수 이하): {avg_delay*1000:.2f}ms\n필터 계수:\nb = [{b_str}]\na = [{a_str}]""",
            'frequency_response': {
                'freq': freq.tolist(),
                'magnitude': magnitude.tolist(),
                'phase': phase.tolist()
            }
        }
    
    elif filter_type == 'bpf':
        # Calculate filter coefficients
        nyquist = sampling_freq / 2
        low = params['low_freq'] / nyquist
        high = params['high_freq'] / nyquist
        b, a = signal.butter(params['order'], [low, high], btype='band', analog=False)
        
        # Calculate frequency response
        w, h = signal.freqz(b, a, worN=1024)
        freq = w * sampling_freq / (2 * np.pi)
        magnitude = 20 * np.log10(np.abs(h))
        phase = np.unwrap(np.angle(h)) * 180 / np.pi
        
        # Calculate group delay for passband frequencies
        _, gd = signal.group_delay((b, a), w=w)
        
        # Patch: Remove non-finite values for JSON serialization (apply to gd too)
        finite_mask = np.isfinite(freq) & np.isfinite(magnitude) & np.isfinite(phase) & np.isfinite(gd)
        freq = freq[finite_mask]
        magnitude = magnitude[finite_mask]
        phase = phase[finite_mask]
        gd = gd[finite_mask]
        
        passband_mask = (freq >= params['low_freq']) & (freq <= params['high_freq'])
        avg_delay = np.mean(gd[passband_mask]) / sampling_freq  # Convert to seconds
        
        # Format coefficients for display
        b_str = ', '.join([f'{x:.8f}' for x in b])
        a_str = ', '.join([f'{x:.8f}' for x in a])
        
        return {
            'formula': f"""차분 방정식:\ny[n] = {b[0]:.8f}x[n] + {b[1]:.8f}x[n-1] + ... + {b[-1]:.8f}x[n-{len(b)-1}] - {a[1]:.8f}y[n-1] - ... - {a[-1]:.8f}y[n-{len(a)-1}]""",
            'description': f"""필터 형식: IIR, Butterworth\n필터 타입: 대역통과(Band-pass)\n필터 차수: {params['order']}차 ({params['order']}th-order)\n샘플링 주파수: {sampling_freq:.2f}Hz\n주파수 범위: {params['low_freq']}Hz - {params['high_freq']}Hz\n예상 지연시간 (통과대역): {avg_delay*1000:.2f}ms\n필터 계수:\nb = [{b_str}]\na = [{a_str}]""",
            'frequency_response': {
                'freq': freq.tolist(),
                'magnitude': magnitude.tolist(),
                'phase': phase.tolist()
            }
        }
    
    elif filter_type == 'ma':
        # For moving average, coefficients are uniform
        window_size = params['window_size']
        b = np.ones(window_size) / window_size
        a = np.array([1.0])
        
        # Calculate frequency response
        w, h = signal.freqz(b, a, worN=1024)
        freq = w * sampling_freq / (2 * np.pi)
        magnitude = 20 * np.log10(np.abs(h))
        phase = np.unwrap(np.angle(h)) * 180 / np.pi
        # (moving average는 group delay 사용 안함)
        
        # Patch: Remove non-finite values for JSON serialization
        finite_mask = np.isfinite(freq) & np.isfinite(magnitude) & np.isfinite(phase)
        freq = freq[finite_mask]
        magnitude = magnitude[finite_mask]
        phase = phase[finite_mask]
        
        # Calculate delay time for moving average (half of window size)
        avg_delay = (window_size / 2) / sampling_freq  # Convert to seconds
        
        # Format coefficients for display
        b_str = ', '.join([f'{x:.8f}' for x in b])
        
        return {
            'formula': f"""차분 방정식:\ny[n] = (1/{window_size})(x[n] + x[n-1] + ... + x[n-{window_size-1}])""",
            'description': f"""필터 형식: FIR\n필터 타입: 이동평균(Moving Average)\n샘플링 주파수: {sampling_freq:.2f}Hz\n윈도우 크기: {window_size} 샘플\n예상 지연시간 (윈도우 크기/2): {avg_delay*1000:.2f}ms\n필터 계수:\nb = [{b_str}]\na = [1.00000000]""",
            'frequency_response': {
                'freq': freq.tolist(),
                'magnitude': magnitude.tolist(),
                'phase': phase.tolist()
            }
        }
    
    elif filter_type == 'rms':
        window_size = params['window_size']
        avg_delay = (window_size / 2) / sampling_freq  # Convert to seconds

        return {
            'formula': f"y[n] = sqrt( (1/{window_size}) * (x[n]^2 + x[n-1]^2 + ... + x[n-{window_size-1}]^2) )",
            'description': f"Filter Type: Root Mean Square (RMS)\nSampling Frequency: {sampling_freq:.2f}Hz\nWindow Size: {window_size} samples\nEstimated Delay (window_size/2): {avg_delay*1000:.2f}ms",
            'frequency_response': {
                'freq': [],
                'magnitude': [],
                'phase': []
            }
        }
    
    return {
        'formula': 'Unknown filter type',
        'description': 'Unknown filter type'
    } 
