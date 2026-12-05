"""Bounded raw-sample frequency analysis; legacy FFT API remains unchanged."""
from contextlib import closing
import numpy as np
from scipy import signal
from .comparison import read_connection
from .storage import iter_connection_chunks
from .db import DB_PATH

MAX_SAMPLES = 262144
MAX_CELLS = 262144

def read_samples(path, parameter, start, end):
    chunks = []; remaining = MAX_SAMPLES + 1
    with closing(read_connection(path)) as conn:
        conn.execute('BEGIN')
        for t,y in iter_connection_chunks(conn,parameter,start,end):
            take = min(remaining,len(t))
            chunks.append((t[:take].copy(),y[:take].copy()))
            remaining -= take
            if not remaining:
                break
    if not chunks:
        raise ValueError('No samples in the selected range.')
    t = np.concatenate([a for a,_ in chunks]); y = np.concatenate([b for _,b in chunks])
    return t[:MAX_SAMPLES], y[:MAX_SAMPLES], len(t)>MAX_SAMPLES

def analyze(t,y,options,truncated=False):
    t=np.asarray(t,dtype=float); y=np.asarray(y,dtype=float)
    if t.size<4 or t.size!=y.size or not np.isfinite(t).all() or not np.isfinite(y).all():
        raise ValueError('Select at least four finite samples without missing values.')
    dt=np.diff(t); step=float(np.median(dt))
    if step<=0 or np.any(np.abs(dt-step)>step*.01):
        raise ValueError('Sampling interval varies by more than 1%; select a uniform contiguous interval.')
    fs=1/step
    mode=options.get('mode','fft'); window=options.get('window','hann')
    if mode not in ('fft','psd','spectrogram') or window not in ('hann','hamming','boxcar'):
        raise ValueError('Invalid spectral mode or window.')
    remove_dc=options.get('remove_dc',True) is True
    requested=int(options.get('nperseg',1024))
    if requested not in (128,256,512,1024,2048,4096,8192):
        raise ValueError('Invalid segment length.')
    nperseg=min(requested,len(y))
    if mode=='fft':
        w=signal.get_window(window,len(y),fftbins=True)
        data=y-np.mean(y) if remove_dc else y
        f=np.fft.rfftfreq(len(y),step)
        v=np.abs(np.fft.rfft(data*w))/w.sum()
        v[1:] *= 2
        if len(y)%2==0: v[-1] /= 2
        df=fs/len(y)
    elif mode=='psd':
        f,v=signal.welch(y,fs=fs,window=window,nperseg=nperseg,noverlap=nperseg//2,
                        detrend='constant' if remove_dc else False,scaling='density')
        df=fs/nperseg
    else:
        # Increase hop, not frequency/time averaging, to bound matrix cells.
        bins=nperseg//2+1
        max_frames=max(1,MAX_CELLS//bins)
        hop=max(nperseg//2,int(np.ceil(max(0,len(y)-nperseg)/max(1,max_frames-1))))
        hop=min(nperseg,hop)
        if 1+(len(y)-nperseg)//hop>max_frames:
            raise ValueError('Spectrogram matrix exceeds budget; select a shorter time interval or larger FFT segment.')
        f,st,z=signal.spectrogram(y,fs=fs,window=window,nperseg=nperseg,noverlap=nperseg-hop,
                                   detrend='constant' if remove_dc else False,scaling='density',mode='psd')
        if z.size>MAX_CELLS:
            raise ValueError('Spectrogram matrix exceeds budget.')
        db=10*np.log10(np.maximum(z,np.finfo(float).tiny))
        return dict(mode=mode,frequencies=f.tolist(),times=(st+t[0]).tolist(),matrix=db.tolist(),
                    sampling_frequency=fs,frequency_resolution=fs/nperseg,sample_count=len(y),
                    used_start=float(t[0]),used_end=float(t[-1]),truncated=truncated,
                    window=window,nperseg=nperseg,hop=hop,mean_removed=remove_dc,
                    normalization='PSD density, dB re 1 unit²/Hz')
    if not np.isfinite(v).all():
        raise ValueError('Spectrum contains non-finite values.')
    peaks,_=signal.find_peaks(v)
    peaks=sorted(peaks,key=lambda i:v[i],reverse=True)[:30]
    # Include DC/Nyquist in arrays but not as local spectral peaks.
    return dict(mode=mode,frequencies=f.tolist(),magnitudes=v.tolist(),
                peaks=[dict(frequency=float(f[i]),value=float(v[i])) for i in peaks],
                sampling_frequency=fs,frequency_resolution=df,sample_count=len(y),
                used_start=float(t[0]),used_end=float(t[-1]),truncated=truncated,
                window=window,nperseg=nperseg if mode=='psd' else len(y),mean_removed=remove_dc,
                normalization='one-sided peak amplitude, coherent-gain corrected' if mode=='fft' else 'Welch one-sided power spectral density (unit²/Hz)')

def spectrum_channel(payload):
    name=payload.get('parameter')
    start,end=float(payload['start']),float(payload['end'])
    if not isinstance(name,str) or not name or not np.isfinite([start,end]).all() or start>=end:
        raise ValueError('Select one channel and a valid time range.')
    t,y,truncated=read_samples(DB_PATH,name,start,end)
    return analyze(t,y,payload,truncated)
