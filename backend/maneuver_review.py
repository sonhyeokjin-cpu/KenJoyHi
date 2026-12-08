"""Deterministic maneuver screening; never an approved flight-test acceptance rule."""
import json
import math
import numpy as np
from scipy.ndimage import median_filter
from scipy.signal import find_peaks

CATALOG = json.loads("{\"roles\":{\"speed\":[\"대기속도 IAS / CAS / TAS\",[\"kt\",\"m/s\",\"km/h\"],\"대기 상대속도. 지상속도와 혼용하지 마세요.\"],\"gs\":[\"지상 수평속도\",[\"kt\",\"m/s\",\"km/h\"],\"GPS 기반 수평 속력. Hover 탐색에 사용합니다.\"],\"vs\":[\"수직속도\",[\"m/s\",\"ft/min\",\"ft/s\"],\"상승이 양수. 하강이 양수인 채널은 부호 반전을 선택하세요.\"],\"alt\":[\"고도\",[\"m\",\"ft\"],\"공력고도 또는 지정한 기준의 고도. 기준면을 확인하세요.\"],\"agl\":[\"지상고도 (AGL)\",[\"m\",\"ft\"],\"지면으로부터의 높이. 공력고도와 혼용하지 마세요.\"],\"bank\":[\"Roll / Bank\",[\"deg\",\"rad\"],\"우측 뱅크 양수의 자세각.\"],\"heading\":[\"Heading (true 또는 magnetic)\",[\"deg\",\"rad\"],\"시계방향 양수, 한 종류의 방위 기준을 유지하세요.\"],\"pitch\":[\"Pitch\",[\"deg\",\"rad\"],\"기수 상승 양수.\"],\"nz\":[\"Normal load factor Nz\",[\"g\",\"m/s²\"],\"정상 수평비행에서 +1g 또는 −1g인 비력/하중배수 채널. 부호 선택으로 내부 +1g 정규화. 중력 제거 가속도 사용 금지.\"],\"q\":[\"Pitch rate q\",[\"deg/s\",\"rad/s\"],\"기수 상승 양수의 동체 각속도.\"],\"p\":[\"Roll rate p\",[\"deg/s\",\"rad/s\"],\"우측 롤 양수의 동체 각속도.\"],\"r\":[\"Yaw rate r\",[\"deg/s\",\"rad/s\"],\"우측 요 양수의 동체 각속도.\"],\"control\":[\"주 조종입력\",[\"raw\",\"%\",\"deg\",\"rad\",\"mm\",\"N\"],\"조종사 입력 또는 액추에이터 입력 중 시험 목적에 맞는 하나. 트림 기준 상대 변화를 사용합니다.\"],\"aoa\":[\"AOA\",[\"deg\",\"rad\"],\"받음각; 부호와 센서 유효 범위 확인.\"],\"aos\":[\"AOS\",[\"deg\",\"rad\"],\"옆미끄럼각; 부호 및 장착 기준 확인.\"],\"rpm\":[\"Rotor RPM\",[\"%\",\"raw\"],\"로터 회전수. %와 실제 rpm을 구분하세요(raw는 저장 단위).\"],\"torque\":[\"Torque / Power\",[\"raw\",\"%\"],\"토크 또는 출력의 원본 통계 확인용.\"],\"wow\":[\"Weight on wheels\",[\"raw\"],\"지상 상태=1, 공중=0으로 코딩된 채널만 사용.\"],\"signal\":[\"극값 탐색 채널\",[\"raw\",\"g\",\"m/s²\",\"%\",\"deg\",\"rad\",\"kt\",\"m/s\",\"N\",\"mm\"],\"원하는 하중, 진동, 토크 등. raw는 저장 단위 그대로.\"],\"response\":[\"주 응답 채널\",[\"raw\",\"deg\",\"deg/s\",\"g\",\"m/s²\",\"%\"],\"조종입력에 대응하는 주 응답. 원본 통계와 발생시간 확인용.\"]},\"templates\":{\"ground\":{\"label\":\"지상 안정 운용\",\"type\":\"정적\",\"air\":\"공통\",\"req\":[\"wow\",\"gs\"],\"rec\":[\"rpm\",\"torque\"],\"opt\":[\"nz\"],\"rule\":\"WOW=1, 지상속도 ≤1 m/s, 5초 이상. 엔진 상태는 별도 확인.\",\"method\":\"ground\",\"defaults\":{\"duration\":5}},\"hover\":{\"label\":\"Hover / 제자리 비행\",\"type\":\"정적\",\"air\":\"회전익\",\"req\":[\"gs\",\"vs\",\"agl\"],\"rec\":[\"bank\",\"pitch\",\"rpm\"],\"opt\":[\"torque\",\"nz\"],\"rule\":\"지상속도 ≤2 m/s, |수직속도| ≤0.5 m/s, AGL >1 m, 5초 이상. 지면효과 구분은 별도 확인.\",\"method\":\"hover\",\"defaults\":{\"duration\":5}},\"level\":{\"label\":\"정상 수평비행\",\"type\":\"준정적\",\"air\":\"공통\",\"req\":[\"speed\",\"vs\",\"bank\"],\"rec\":[\"alt\",\"nz\"],\"opt\":[\"pitch\",\"rpm\",\"torque\",\"aoa\",\"aos\"],\"rule\":\"|수직속도| ≤0.5 m/s, |Bank| ≤5°, 대기속도 변화율 ≤0.5 m/s², 속도 >5 m/s, 5초 이상.\",\"method\":\"level\",\"defaults\":{\"duration\":5}},\"climb\":{\"label\":\"정상 상승\",\"type\":\"준정적\",\"air\":\"공통\",\"req\":[\"speed\",\"vs\",\"bank\"],\"rec\":[\"alt\",\"pitch\",\"torque\"],\"opt\":[\"rpm\",\"nz\",\"aoa\"],\"rule\":\"수직속도 ≥0.5 m/s, |Bank| ≤10°, 속도 변화율 ≤0.5 m/s², 수직속도 변화율 ≤0.3 m/s², 5초 이상.\",\"method\":\"climb\",\"defaults\":{\"duration\":5}},\"descent\":{\"label\":\"정상 하강\",\"type\":\"준정적\",\"air\":\"공통\",\"req\":[\"speed\",\"vs\",\"bank\"],\"rec\":[\"alt\",\"pitch\",\"torque\"],\"opt\":[\"rpm\",\"nz\",\"aoa\"],\"rule\":\"수직속도 ≤−0.5 m/s, |Bank| ≤10°, 속도 변화율 ≤0.5 m/s², 수직속도 변화율 ≤0.3 m/s², 5초 이상.\",\"method\":\"descent\",\"defaults\":{\"duration\":5}},\"vertical_climb\":{\"label\":\"수직 상승\",\"type\":\"준정적\",\"air\":\"회전익\",\"req\":[\"gs\",\"vs\",\"agl\"],\"rec\":[\"torque\",\"rpm\"],\"opt\":[\"pitch\",\"bank\",\"nz\"],\"rule\":\"지상속도 ≤2 m/s, 수직속도 ≥0.5 m/s, 수직속도 변화율 ≤0.3 m/s², AGL >1 m, 3초 이상.\",\"method\":\"vertical_climb\",\"defaults\":{\"duration\":3}},\"vertical_descent\":{\"label\":\"수직 하강\",\"type\":\"준정적\",\"air\":\"회전익\",\"req\":[\"gs\",\"vs\",\"agl\"],\"rec\":[\"torque\",\"rpm\"],\"opt\":[\"pitch\",\"bank\",\"nz\"],\"rule\":\"지상속도 ≤2 m/s, 수직속도 ≤−0.5 m/s, 수직속도 변화율 ≤0.3 m/s², AGL >1 m, 3초 이상.\",\"method\":\"vertical_descent\",\"defaults\":{\"duration\":3}},\"turn\":{\"label\":\"Bank Turn / 선회\",\"type\":\"준정적·동적\",\"air\":\"공통\",\"req\":[\"bank\",\"heading\"],\"rec\":[\"speed\",\"vs\",\"nz\",\"p\"],\"opt\":[\"aos\",\"alt\",\"rpm\",\"torque\"],\"rule\":\"|Bank| ≥10°, 같은 방향 방위 변화율 ≥0.5°/s가 2초 이상. 인접 |Bank| >5° 구간까지 확장하여 Roll-in/out 포함. 수평·협조 여부는 별도 검토.\",\"method\":\"turn\",\"defaults\":{\"duration\":2,\"amplitude\":10}},\"accel\":{\"label\":\"가속 비행\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"speed\"],\"rec\":[\"vs\",\"pitch\",\"torque\"],\"opt\":[\"nz\",\"rpm\",\"alt\"],\"rule\":\"대기속도 변화율 ≥0.5 m/s², 2초 이상. 목표속도는 별도 입력 가능.\",\"method\":\"accel\",\"defaults\":{\"duration\":2,\"amplitude\":0.5}},\"decel\":{\"label\":\"감속 비행\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"speed\"],\"rec\":[\"vs\",\"pitch\",\"torque\"],\"opt\":[\"nz\",\"rpm\",\"alt\"],\"rule\":\"대기속도 변화율 ≤−0.5 m/s², 2초 이상.\",\"method\":\"decel\",\"defaults\":{\"duration\":2,\"amplitude\":0.5}},\"pull\":{\"label\":\"Pull-up / 양하중 기동\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"nz\"],\"rec\":[\"q\",\"pitch\",\"control\",\"speed\"],\"opt\":[\"alt\",\"aoa\",\"torque\",\"rpm\"],\"rule\":\"기동 직전 국부 기준 하중 대비 증가하는 국부 피크와 회복구간. 기본 최소 ΔNz 0.15g (빌드업 탐색 시 0.08g). 국부 기준 불명확 시 경고. q는 보조 근거.\",\"method\":\"pull\",\"defaults\":{\"duration\":0.3,\"amplitude\":0.15}},\"push\":{\"label\":\"Push-over / 감하중 기동\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"nz\"],\"rec\":[\"q\",\"pitch\",\"control\",\"speed\"],\"opt\":[\"alt\",\"aoa\",\"torque\",\"rpm\"],\"rule\":\"기동 직전 국부 기준 하중 대비 감소하는 국부 피크와 회복구간. 기본 최소 ΔNz 0.15g (빌드업 탐색 시 0.08g). 국부 기준 불명확 시 경고. q는 보조 근거.\",\"method\":\"push\",\"defaults\":{\"duration\":0.3,\"amplitude\":0.15}},\"doublet_pitch\":{\"label\":\"Pitch Doublet\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"control\"],\"rec\":[\"q\",\"response\",\"speed\"],\"opt\":[\"nz\",\"alt\",\"rpm\",\"torque\"],\"rule\":\"국부 트림 대비 서로 반대 방향의 두 입력과 복귀. 각 입력 0.2~10초, 지속시간 비 0.5~2, 반전 공백 ≤0.5초. 최소 진폭은 신호 잡음·변동 범위에서 추정.\",\"method\":\"doublet\",\"defaults\":{\"duration\":0.4}},\"steps_pitch\":{\"label\":\"Pitch 3-2-1-1\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"control\"],\"rec\":[\"q\",\"response\",\"speed\"],\"opt\":[\"nz\",\"alt\",\"rpm\"],\"rule\":\"국부 트림 대비 네 개의 교대 입력과 복귀, 지속시간 비 3:2:1:1의 각 항 ±50%. 입력당 0.2~10초. 최소 진폭은 잡음·변동 범위에서 추정.\",\"method\":\"steps\",\"defaults\":{\"duration\":0.8}},\"doublet_roll\":{\"label\":\"Roll Doublet\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"control\"],\"rec\":[\"p\",\"response\",\"speed\"],\"opt\":[\"nz\",\"alt\",\"rpm\",\"torque\"],\"rule\":\"국부 트림 대비 서로 반대 방향의 두 입력과 복귀. 각 입력 0.2~10초, 지속시간 비 0.5~2, 반전 공백 ≤0.5초. 최소 진폭은 신호 잡음·변동 범위에서 추정.\",\"method\":\"doublet\",\"defaults\":{\"duration\":0.4}},\"steps_roll\":{\"label\":\"Roll 3-2-1-1\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"control\"],\"rec\":[\"p\",\"response\",\"speed\"],\"opt\":[\"nz\",\"alt\",\"rpm\"],\"rule\":\"국부 트림 대비 네 개의 교대 입력과 복귀, 지속시간 비 3:2:1:1의 각 항 ±50%. 입력당 0.2~10초. 최소 진폭은 잡음·변동 범위에서 추정.\",\"method\":\"steps\",\"defaults\":{\"duration\":0.8}},\"doublet_yaw\":{\"label\":\"Yaw Doublet\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"control\"],\"rec\":[\"r\",\"response\",\"speed\"],\"opt\":[\"nz\",\"alt\",\"rpm\",\"torque\"],\"rule\":\"국부 트림 대비 서로 반대 방향의 두 입력과 복귀. 각 입력 0.2~10초, 지속시간 비 0.5~2, 반전 공백 ≤0.5초. 최소 진폭은 신호 잡음·변동 범위에서 추정.\",\"method\":\"doublet\",\"defaults\":{\"duration\":0.4}},\"steps_yaw\":{\"label\":\"Yaw 3-2-1-1\",\"type\":\"동적\",\"air\":\"공통\",\"req\":[\"control\"],\"rec\":[\"r\",\"response\",\"speed\"],\"opt\":[\"nz\",\"alt\",\"rpm\"],\"rule\":\"국부 트림 대비 네 개의 교대 입력과 복귀, 지속시간 비 3:2:1:1의 각 항 ±50%. 입력당 0.2~10초. 최소 진폭은 잡음·변동 범위에서 추정.\",\"method\":\"steps\",\"defaults\":{\"duration\":0.8}},\"peak_max\":{\"label\":\"최대값 / Peak\",\"type\":\"과도응답\",\"air\":\"공통\",\"req\":[\"signal\"],\"rec\":[\"response\"],\"opt\":[\"speed\",\"alt\",\"nz\",\"rpm\",\"torque\"],\"rule\":\"원본 해상도 극대 후보. 최소 Prominence 공란이면 차분 잡음·변동폭으로 추정. 피크 전후 기본 1초. 독립 피크 최소 간격 0.5초.\",\"method\":\"peak_max\",\"defaults\":{\"duration\":0}},\"peak_min\":{\"label\":\"최소값 / Trough\",\"type\":\"과도응답\",\"air\":\"공통\",\"req\":[\"signal\"],\"rec\":[\"response\"],\"opt\":[\"speed\",\"alt\",\"nz\",\"rpm\",\"torque\"],\"rule\":\"원본 해상도 극소 후보. 최소 Prominence 공란이면 차분 잡음·변동폭으로 추정. 피크 전후 기본 1초. 독립 피크 최소 간격 0.5초.\",\"method\":\"peak_min\",\"defaults\":{\"duration\":0}},\"stall_approach\":{\"label\":\"실속 접근 · 감속/AOA 상승\",\"air\":\"고정익\",\"type\":\"동적\",\"req\":[\"speed\",\"aoa\"],\"rec\":[\"nz\",\"pitch\",\"vs\"],\"opt\":[\"bank\",\"alt\",\"control\"],\"rule\":\"대기속도 감소율 ≥0.3 m/s² 및 AOA 증가율 ≥0.3°/s가 2초 이상 동반되는 구간. 실속 발생·실속속도 판정이 아님.\",\"method\":\"stall_approach\",\"defaults\":{\"duration\":2,\"amplitude\":0.3}},\"pedal_turn\":{\"label\":\"Hover Turn / 페달 선회\",\"air\":\"회전익\",\"type\":\"동적\",\"req\":[\"gs\",\"vs\",\"agl\",\"heading\"],\"rec\":[\"r\",\"control\",\"rpm\"],\"opt\":[\"bank\",\"torque\",\"nz\"],\"rule\":\"지상속도 ≤2 m/s, |수직속도| ≤0.5 m/s, AGL >1 m에서 |방위 변화율| ≥2°/s가 같은 방향으로 2초 이상.\",\"method\":\"pedal_turn\",\"defaults\":{\"duration\":2,\"amplitude\":2}}},\"profiles\":{\"general\":{\"label\":\"범용 / 미지정\",\"air\":\"all\",\"reference\":\"일반 물리 기반 탐색. 승인 기준 별도.\"},\"part23\":{\"label\":\"FAR Part 23 · Normal airplane\",\"air\":\"fixed\",\"reference\":\"§23.2005, §23.2135, §23.2145, §23.2150 · Level/속도/개정 기준 확인\"},\"part25\":{\"label\":\"FAR Part 25 · Transport airplane\",\"air\":\"fixed\",\"reference\":\"§25.143, §25.181, §25.201, §25.337 · 조종성, 안정성, 실속, 설계하중\"},\"part27\":{\"label\":\"FAR Part 27 · Normal rotorcraft\",\"air\":\"rotary\",\"reference\":\"§27.143, §27.181, §27.337 · 중량, CG, RPM, 동력 상태 확인\"},\"part29a\":{\"label\":\"FAR Part 29 · Category A\",\"air\":\"rotary\",\"reference\":\"§29.143, §29.181, §29.337 · 동력/이착륙 조건 확인\"},\"part29b\":{\"label\":\"FAR Part 29 · Category B\",\"air\":\"rotary\",\"reference\":\"§29.143, §29.181, §29.337 · 운용조건 확인\"},\"powered\":{\"label\":\"§21.17(b) · Powered-lift / Special class\",\"air\":\"all\",\"reference\":\"기종별 승인 기준 및 Hover/Transition/Wing-borne 구분 필요\"},\"military\":{\"label\":\"Military / Custom\",\"air\":\"all\",\"reference\":\"사업별 감항인증기준 및 승인 시험카드. ADS-33/MIL-HDBK-516 적용 여부 확인\"}}}")
TEMPLATES = CATALOG['templates']
ROLES = CATALOG['roles']
VERSION = 'maneuver-rules-2'
PROFILES = CATALOG['profiles']
BUILD_METHODS = {'pull','push','turn','doublet','steps','accel','decel','stall_approach','pedal_turn'}
MAX_GRID = 360_000
MAX_CANDIDATES = 20_000
FACTORS = {'kt':1852/3600,'km/h':1/3.6,'ft':.3048,'ft/min':.3048/60,'ft/s':.3048,
           'rad':180/math.pi,'rad/s':180/math.pi,'m/s²':1/9.80665}
# Convert only physical roles; generic control/signal/response keep selected stored units.
def factor(role,unit):
    return FACTORS.get(unit,1.) if role not in ('signal','control','response','torque','rpm','wow') else 1.

def normalize(spec,names):
    from .flight_review import number, text, rows
    if not isinstance(spec,dict) or spec.get('type') not in TEMPLATES:
        raise ValueError('Unknown maneuver template')
    key=spec['type']; template=TEMPLATES[key]
    mapping=spec.get('mapping',{})
    if not isinstance(mapping,dict):raise ValueError('Invalid maneuver mapping')
    allowed=set(template['req']+template['rec']+template['opt'])
    if set(mapping)-allowed:raise ValueError('Unknown maneuver role')
    out={}
    for role,m in mapping.items():
        if not isinstance(m,dict):raise ValueError('Invalid role mapping')
        name=m.get('channel','')
        if not name:continue
        if name not in names or m.get('unit') not in ROLES[role][1]:
            raise ValueError('Confirm exact channel and stored unit: '+role)
        sign=m.get('sign',1)
        if type(sign) is not int or sign not in (-1,1):raise ValueError('Invalid channel sign')
        if role=='wow' and sign!=1:raise ValueError('WOW must be 0/1')
        out[role]=dict(channel=name,unit=m['unit'],sign=sign)
    if any(r not in out for r in template['req']):raise ValueError('Required maneuver channels missing: '+', '.join(r for r in template['req'] if r not in out))
    extra=[]
    for r in rows(spec.get('extra',[]),'extra evaluation channels',20):
        name=text(r.get('channel',''),'channel',1024,True)
        if name not in names:raise ValueError('Unknown extra channel: '+name)
        extra.append(dict(channel=name,unit=text(r.get('unit',''),'unit',40)))
    c=spec.get('criteria',{})
    if not isinstance(c,dict):raise ValueError('Invalid maneuver criteria')
    allowed_c={'amplitude','min_duration','max_duration','target_min','target_max','pre','post','gap'}
    if set(c)-allowed_c:raise ValueError('Unknown maneuver criteria')
    vals={k:number(c.get(k),k,0 if k not in ('target_min','target_max') else None,
                   3600 if k in ('min_duration','max_duration','pre','post','gap') else None,True) for k in allowed_c}
    if vals['amplitude']==0 or vals['gap']==0 or vals['max_duration']==0:raise ValueError('Amplitude, gap and max duration must be positive')
    if vals['target_min'] is not None and vals['target_max'] is not None and vals['target_min']>vals['target_max']:raise ValueError('Target bounds reversed')
    if vals['max_duration'] is not None and vals['min_duration'] is not None and vals['max_duration']<vals['min_duration']:raise ValueError('Duration bounds reversed')
    profile=spec.get('profile',{})
    if not isinstance(profile,dict):raise ValueError('Invalid aircraft profile')
    cert=profile.get('cert','general')
    if cert not in PROFILES:raise ValueError('Unknown certification profile')
    speed_basis=profile.get('speed_basis','unspecified')
    if speed_basis not in ('unspecified','IAS','CAS','TAS'):raise ValueError('Unknown airspeed basis')
    baseline=spec.get('baseline','local')
    if baseline not in ('local','one_g'):raise ValueError('Invalid Nz baseline')
    buildup=spec.get('buildup',{})
    if not isinstance(buildup,dict):raise ValueError('Invalid buildup options')
    enabled=buildup.get('enabled',False)
    if type(enabled) is not bool:raise ValueError('Invalid buildup switch')
    gap=number(buildup.get('max_gap'),'buildup max gap',1,3600,True)
    tol=number(buildup.get('tolerance'),'buildup tolerance (%)',0,50,True)
    level_basis=buildup.get('level_basis','strength')
    if level_basis not in ('strength','absolute_nz') or (level_basis=='absolute_nz' and template['method'] not in ('pull','push')):raise ValueError('Invalid buildup level basis')
    levels=buildup.get('levels','')
    if not isinstance(levels,str) or len(levels)>512:raise ValueError('Invalid buildup levels')
    if levels.strip():
        try:lv=[float(x.strip()) for x in levels.split(',')]
        except ValueError:raise ValueError('Enter comma-separated numeric buildup levels')
        descending=level_basis=='absolute_nz' and template['method']=='push'
        if len(lv)>30 or any(not math.isfinite(x) or (level_basis=='strength' and x<0) for x in lv) or any((a<=b if descending else a>=b) for a,b in zip(lv,lv[1:])):raise ValueError('Invalid buildup level order or value')
    return dict(type=key,mapping=out,extra=extra,criteria=vals,
                profile=dict(cert=cert,name=text(profile.get('name',''),'profile name',100),basis=text(profile.get('basis',''),'certification basis',300),speed_basis=speed_basis),
                baseline=baseline,buildup=dict(enabled=enabled,max_gap=gap,tolerance=tol,levels=levels,level_basis=level_basis))

def channels(spec):
    return list(dict.fromkeys([m['channel'] for m in spec['mapping'].values()]+[m['channel'] for m in spec['extra']]))

def grid_signal(data,m,role,grid,gap_override,stop,step):
    name=m['channel']; z=np.full(len(grid),np.nan)
    if name not in data:return z
    streaming=hasattr(data,'chunks')
    if streaming:
        gap=data.gap(name,None); chunks=data.chunks(name)
    else:
        t,y=data[name];gap=3*float(np.median(np.diff(t))) if len(t)>1 else 0.;chunks=[(t,y)]
    # Reject slower native channels for dynamic scans; steady scans tolerate 2 s gaps.
    limit=2. if step==.5 else .5
    gap=min(gap,limit,gap_override if gap_override is not None else limit)
    prev=None;invalid_grid=np.zeros(len(grid),dtype=bool)
    for t,y in chunks:
        if stop():raise InterruptedError('Cancelled')
        t=np.asarray(t,dtype=float);y=np.asarray(y,dtype=float)*factor(role,m['unit'])*m['sign']
        if not len(t):continue
        if prev is not None:t=np.r_[prev[0],t];y=np.r_[prev[1],y]
        prev=(t[-1],y[-1])
        a,b=np.searchsorted(grid,[t[0],t[-1]]);b=np.searchsorted(grid,t[-1],side='right')
        if a>=b:continue
        g=grid[a:b];j=np.searchsorted(t,g);j=np.clip(j,0,len(t)-1)
        exact=np.abs(t[j]-g)<=1e-8
        left=np.maximum(0,j-1);dt=t[j]-t[left]
        valid=(~exact)&(dt>0)&(dt<=gap)&np.isfinite(y[left])&np.isfinite(y[j])
        if role=='wow':valid&=(y[left]==y[j])
        delta=y[j]-y[left]
        if role in ('heading','bank','pitch'):delta=(delta+180)%360-180
        vals=np.full(len(g),np.nan)
        vals[valid]=y[left[valid]]+delta[valid]*(g[valid]-t[left[valid]])/dt[valid]
        vals[exact]=y[j[exact]]
        z[a:b]=vals
        # A short invalid native edge may fall entirely between detector ticks.
        # Mark the next grid point invalid even when interpolation missed that gap.
        bad=(np.diff(t)>gap)|~np.isfinite(y[:-1])|~np.isfinite(y[1:])
        if bad.any():
            ix=np.searchsorted(grid,t[1:][bad],side='left');ix=ix[ix<len(grid)];invalid_grid[ix]=True
    z[invalid_grid]=np.nan
    return z

def runs(mask):
    m=np.asarray(mask,dtype=bool)
    return zip(np.flatnonzero(m&np.r_[True,~m[:-1]]),np.flatnonzero(m&np.r_[~m[1:],True]))

def smooth(x):
    z=x.copy()
    for a,b in runs(np.isfinite(x)):
        if b-a>=2:z[a:b+1]=median_filter(x[a:b+1],size=3,mode='nearest')
    return z

def rate(x,step,angle=False):
    d=np.diff(x)
    if angle:d=(d+180)%360-180
    return np.r_[np.nan,d/step]

def auto_amp(x,fraction=.02):
    if len(x)<3:return math.inf
    d=np.diff(x);mad=float(np.median(np.abs(d-np.median(d))))
    return max(6*1.4826*mad, fraction*float(np.ptp(x)),1e-12)

def native_peaks(spec,data,start,end,stop):
    """Native extrema, explicit bounded sample budget, no detector-grid decimation."""
    c=spec['criteria'];m=spec['mapping']['signal'];name=m['channel']
    if name not in data:return [],0.,['native signal unavailable']
    streaming=hasattr(data,'chunks')
    chunks=data.chunks(name,start,end) if streaming else [data[name]]
    parts=[];total=0
    for t,y in chunks:
        if stop():raise InterruptedError('Cancelled')
        t=np.asarray(t,dtype=float);y=np.asarray(y,dtype=float)
        keep=(t>=start)&(t<=end);t=t[keep];y=y[keep]
        total+=len(t)
        if total>5_000_000:raise ValueError('Native peak scan exceeds 5 million samples; narrow review range')
        if len(t):parts.append((t,y))
    if total<3:return [],0.,['insufficient native samples']
    t=np.concatenate([x[0] for x in parts]);x=np.concatenate([x[1] for x in parts])*m['sign']
    dt=np.diff(t)
    if not np.isfinite(t).all() or np.any(dt<=0):raise ValueError('Invalid native peak timestamps')
    gap=data.gap(name,None) if streaming else 3*float(np.median(dt))
    if c['gap'] is not None:gap=min(gap,c['gap'])
    finite=np.isfinite(x);edge=finite[1:]&finite[:-1]&(dt<=gap)
    starts=np.flatnonzero(finite&np.r_[True,~edge]);ends=np.flatnonzero(finite&np.r_[~edge,True])
    sign=1 if spec['type']=='peak_max' else -1
    pre=c['pre'] if c['pre'] is not None else 1.;post=c['post'] if c['post'] is not None else pre
    out=[];coverage=0.
    for a,b in zip(starts,ends):
        if stop():raise InterruptedError('Cancelled')
        coverage+=float(t[b]-t[a])
        if b-a<2:continue
        s=sign*x[a:b+1];ts=t[a:b+1];threshold=c['amplitude'] if c['amplitude'] is not None else auto_amp(s)
        wlen=max(3,min(len(s),int(30/max(float(np.median(np.diff(ts))),1e-9))|1))
        ids,props=find_peaks(s,prominence=threshold,wlen=wlen)
        if len(ids)>MAX_CANDIDATES:raise ValueError('Native peak complexity budget exceeded; adjust prominence/range')
        # Enforce minimum separation in actual seconds, keeping more prominent peaks first.
        from bisect import bisect_left
        chosen=[];times=[]
        for k in np.argsort(-props['prominences'],kind='stable'):
            i=int(ids[k]);p=float(ts[i]);j=bisect_left(times,p)
            if (j and p-times[j-1]<.5) or (j<len(times) and times[j]-p<.5):continue
            times.insert(j,p);chosen.insert(j,i)
        for i in chosen:
            k=a+i;v=float(x[k]);lo=max(a,int(np.searchsorted(t,t[k]-pre,side='left')));hi=min(b,int(np.searchsorted(t,t[k]+post,side='right'))-1)
            lo=min(lo,k);hi=max(hi,k)
            if hi<=lo:lo=max(a,k-1);hi=min(b,k+1)
            mismatch=(c['target_min'] is not None and v<c['target_min']) or (c['target_max'] is not None and v>c['target_max'])
            out.append(dict(start=float(t[lo]),end=float(t[hi]),trigger=float(t[k]),recovery=float(t[k]),anchor=float(t[k]),metric=v,
                role='signal',criteria_status='outside_target' if mismatch else 'criteria_observed' if c['target_min'] is not None or c['target_max'] is not None else 'heuristic',
                notes=['native peak; raw min/max below refer to context window'],detector_step_s=None))
            if len(out)>MAX_CANDIDATES:raise ValueError('Native peak candidate budget exceeded')
    return out,coverage,[]

def build_strength_label(method):
    return {'pull':'ΔNz (g)','push':'|ΔNz| (g)','turn':'|Bank| (deg)','doublet':'|input−trim| (stored unit)',
            'steps':'|input−trim| (stored unit)','accel':'ΔSpeed (m/s)','decel':'|ΔSpeed| (m/s)',
            'stall_approach':'ΔAOA (deg)','pedal_turn':'|ΔHeading| (deg)'}.get(method,'detector metric')

def annotate_buildup(spec,candidates):
    """Chronological observation only; retain every independent candidate."""
    opt=spec['buildup'];method=TEMPLATES[spec['type']]['method']
    if not opt['enabled'] or method not in BUILD_METHODS:return
    gap=opt['max_gap'] if opt['max_gap'] is not None else 120.
    tol=(opt['tolerance'] if opt['tolerance'] is not None else 10.)/100.
    levels=[float(x) for x in opt['levels'].split(',')] if opt['levels'].strip() else []
    series=stage=attempt=0;prev=None;reference=None
    for c in sorted(candidates,key=lambda x:(x['trigger'],x['anchor'])):
        strength=c.get('strength')
        if strength is None or not math.isfinite(strength):continue
        same=prev is not None and c['segment']==prev['segment'] and c.get('direction')==prev.get('direction') and 0<=c['trigger']-prev['recovery']<=gap
        if not same or strength<reference*(1-tol):
            series+=1;stage=1;attempt=1;reference=strength
        elif strength>reference*(1+tol):
            stage+=1;attempt=1;reference=strength
        else:attempt+=1
        evidence=dict(series=series,stage=stage,attempt=attempt,strength=strength,unit=build_strength_label(method),status='observed_intensity_only')
        if levels:
            observed=c['metric'] if opt['level_basis']=='absolute_nz' else strength
            nearest=min(range(len(levels)),key=lambda i:abs(levels[i]-observed));target=levels[nearest]
            evidence.update(planned_level=nearest+1,planned_value=target,planned_observed=observed,planned_basis=opt['level_basis'],planned_match=abs(observed-target)<=abs(target)*tol+1e-12)
        c['buildup']=evidence;prev=c

def effective_defaults(spec):
    d=TEMPLATES[spec['type']];c=spec['criteria'];m=d['method'];amp=d['defaults'].get('amplitude')
    build=spec['buildup']['enabled']
    if build:amp={'pull':.08,'push':.08,'turn':5.,'accel':.25,'decel':.25,'pedal_turn':1.}.get(m,amp)
    part25=spec['profile']['cert']=='part25' and m=='stall_approach'
    if part25:amp=.1
    return dict(amplitude=c['amplitude'] if c['amplitude'] is not None else amp,
                duration=c['min_duration'] if c['min_duration'] is not None else d['defaults']['duration'],
                aoa_rate=.1 if part25 else .3,input_auto_fraction=.005 if build else .02)

def local_load_excursions(y,step,threshold,mode,stop):
    """Signed load, local pre-excursion reference, bounded neighboring valleys."""
    ids,props=find_peaks(y,prominence=threshold,distance=max(1,int(.5/step)),wlen=min(len(y),max(3,int(30/step)|1)))
    if len(ids)>MAX_CANDIDATES:raise ValueError('Load peak complexity budget exceeded')
    valleys=[int(ids[k]+np.argmin(y[ids[k]:ids[k+1]+1])) for k in range(len(ids)-1)]
    for k,i in enumerate(ids):
        if stop():raise InterruptedError('Cancelled')
        left=max(int(props['left_bases'][k]),valleys[k-1] if k else 0)
        right=min(int(props['right_bases'][k]),valleys[k] if k<len(valleys) else len(y)-1)
        base=float(y[left]) if mode=='local' else (1. if mode=='one_g_pull' else -1.)
        if y[i]-base<threshold:continue
        a=b=int(i)
        while a>left and y[a-1]-base>threshold*.5:a-=1
        while b<right and y[b+1]-base>threshold*.5:b+=1
        notes=[]
        if mode=='local':
            n=max(2,int(round(1/step)));trim=y[max(0,a-n):a]
            if len(trim)>=n and np.ptp(trim)<=threshold*.5:
                base=float(np.median(trim))
                if y[i]-base<threshold:continue
                a=b=int(i)
                while a>left and y[a-1]-base>threshold*.5:a-=1
                while b<right and y[b+1]-base>threshold*.5:b+=1
            else:notes.append('local baseline provisional: stable 1 s trim not established')
        if a==left and y[a]-base>threshold*.5:notes.append('onset may be incomplete')
        if b==right and y[b]-base>threshold*.5:notes.append('recovery may be incomplete')
        yield a,b,int(i),base,notes

def detect(spec,data,start,end,stop,steady_match=None,steady_known=None):
    if spec['type'] in ('peak_max','peak_min'):return native_peaks(spec,data,start,end,stop)
    tdef=TEMPLATES[spec['type']];method=tdef['method'];c=spec['criteria']
    step=.5 if tdef['type'] in ('정적','준정적') else .1
    n=int(math.floor((end-start)/step))+1
    if n>MAX_GRID:raise ValueError('Maneuver detection grid budget exceeded; narrow review range')
    if n<2:return [],0.,[]
    g=start+np.arange(n)*step
    # Required roles define common coverage. Recommended q is an independent corroboration.
    required=tdef['req'];needed=list(required)
    if method in ('pull','push') and 'q' in spec['mapping']:needed.append('q')
    if method=='stall_approach' and 'bank' in spec['mapping']:needed.append('bank')
    z={r:grid_signal(data,spec['mapping'][r],r,g,c['gap'],stop,step) for r in needed}
    valid=np.logical_and.reduce([np.isfinite(z[r]) for r in required])
    def interval_mask(intervals):
        mask=np.zeros(n,dtype=bool)
        for a,b in intervals:
            lo=np.searchsorted(g,a,side='left');hi=np.searchsorted(g,b,side='right')
            mask[lo:hi]=True
        return mask
    if steady_known is not None:valid&=interval_mask(steady_known)
    cov=sum((b-a)*step for a,b in runs(valid))
    if steady_match is not None:valid&=interval_mask(steady_match)
    zs={}
    for r,x in z.items():
        if r in ('heading','bank','pitch'):
            x=x.copy()
            for a,b in runs(np.isfinite(x)):
                x[a:b+1]=np.rad2deg(np.unwrap(np.deg2rad(x[a:b+1])))
            if r!='heading':x=(x+180)%360-180
        zs[r]=smooth(x) if r!='wow' else x
    warnings=[]
    if method in ('pull','push') and 'q' not in z:warnings.append('q not mapped; load-shape candidate only')
    candidates=[]
    defaults=effective_defaults(spec)
    min_duration=defaults['duration'];amp=defaults['amplitude']
    pre=c['pre'] if c['pre'] is not None else (1. if method in ('pull','push','doublet','steps','turn','peak_max','peak_min') else 0.)
    post=c['post'] if c['post'] is not None else pre
    def emit(a,b,peak,metric,primary,seg_a,seg_b,flags=None,**evidence):
        if stop():raise InterruptedError('Cancelled')
        if (b-a)*step+1e-8<min_duration or (c['max_duration'] is not None and (b-a)*step>c['max_duration']+1e-8):return
        # Context must stay in the contiguous measured detector segment.
        lo=max(seg_a,a-int(math.ceil(pre/step)));hi=min(seg_b,b+int(math.ceil(post/step)))
        if hi<=lo:return
        mismatch=(c['target_min'] is not None and metric<c['target_min']) or (c['target_max'] is not None and metric>c['target_max'])
        notes=list(flags or [])
        if lo>a-pre/step+1e-8 or hi<b+post/step-1e-8:notes.append('context clipped by boundary/gap')
        if a==seg_a or b==seg_b:notes.append('maneuver boundary may be incomplete')
        candidates.append(dict(start=float(g[lo]),end=float(g[hi]),trigger=float(g[a]),recovery=float(g[b]),
            anchor=float(g[peak]),metric=float(metric),role=primary,criteria_status='outside_target' if mismatch else
            'criteria_observed' if c['target_min'] is not None or c['target_max'] is not None else 'heuristic',
            notes=notes,detector_step_s=step,segment=int(seg_a),**evidence))
        if len(candidates)>MAX_CANDIDATES:raise ValueError('Maneuver candidate complexity budget exceeded; narrow range')
    for sa,sb in runs(valid):
        if stop():raise InterruptedError('Cancelled')
        if sb-sa<2:continue
        sl=slice(sa,sb+1);v={r:x[sl] for r,x in zs.items()};m=len(v[required[0]])
        if method in ('pull','push'):
            primary='nz';x=v[primary];sign=1 if method=='pull' else -1
            mode=spec['baseline'] if spec['baseline']=='local' else 'one_g_'+method
            for a,b,i,base,flags in local_load_excursions(sign*x,step,amp,mode,stop):
                if 'q' in v:
                    q=v['q'][a:b+1]
                    if not np.isfinite(q).any() or np.nanmax(sign*q)<1:flags.append('q corroboration missing or inconsistent')
                emit(sa+a,sa+b,sa+i,x[i],primary,sa,sb,flags,baseline_nz=float(sign*base),
                     delta_nz=float(x[i]-sign*base),strength=float(sign*x[i]-base),direction=sign)
            continue
        if method in ('doublet','steps'):
            x=v['control'];threshold=amp if amp is not None else auto_amp(x,defaults['input_auto_fraction'])
            if not np.isfinite(threshold):continue
            # Local trim before each rising excursion; scan ordered signed lobes.
            i=max(2,int(1/step));count=2 if method=='doublet' else 4
            while i<m-2:
                if i%256==0 and stop():raise InterruptedError('Cancelled')
                base=float(np.median(x[max(0,i-int(1/step)):i]))
                if np.max(np.abs(x[max(0,i-int(.5/step)):i]-base))>threshold*.5 or abs(x[i]-base)<threshold:
                    i+=1;continue
                a=i;j=i;lobes=[];direction=1 if x[i]>base else -1;ok=True
                for k in range(count):
                    l=j
                    while j<m and direction*(x[j]-base)>=threshold*.5 and (j-l)*step<=10:j+=1
                    length=(j-l)*step
                    if length<.2-1e-8 or length>10+1e-8:ok=False;break
                    lobes.append((l,j-1,length))
                    if k==count-1:break
                    until=min(m,j+int(.5/step)+1)
                    while j<until and abs(x[j]-base)<threshold*.5:j+=1
                    direction=-direction
                    if j>=until or direction*(x[j]-base)<threshold*.5:ok=False;break
                if ok and j<m and abs(x[j]-base)<=threshold*.5:
                    lengths=np.array([l[2] for l in lobes]);ref=np.array([1,1] if count==2 else [3,2,1,1]);relative=lengths/ref
                    if (max(relative)/min(relative)<=2 if count==2 else np.all(np.abs(relative/np.median(relative)-1)<=.5)):
                        pk=a+int(np.argmax(np.abs(x[a:j]-base)))
                        emit(sa+a,sa+j,sa+pk,abs(x[pk]-base),'control',sa,sb,
                             ['lobe durations s: '+', '.join(f'{q:.2f}' for q in lengths)],strength=float(abs(x[pk]-base)),direction=int(np.sign(x[a]-base)))
                        i=j+1;continue
                i=a+1
            continue
        if method=='ground':
            primary='gs';mask=(v['wow']==1)&(v['gs']>=0)&(v['gs']<=1)
        elif method=='hover':
            primary='gs';mask=(v['gs']>=0)&(v['gs']<=2)&(np.abs(v['vs'])<=.5)&(v['agl']>1)
        elif method in ('vertical_climb','vertical_descent'):
            primary='vs';sign=1 if method=='vertical_climb' else -1
            mask=(v['gs']>=0)&(v['gs']<=2)&(sign*v['vs']>=.5)&(np.abs(rate(v['vs'],step))<=.3)&(v['agl']>1)
        elif method in ('level','climb','descent'):
            primary='speed' if method=='level' else 'vs'
            vertical=np.abs(v['vs'])<=.5 if method=='level' else (v['vs']>=.5 if method=='climb' else v['vs']<=-.5)&(np.abs(rate(v['vs'],step))<=.3)
            mask=vertical&(v['speed']>5)&(np.abs(v['bank'])<=(5 if method=='level' else 10))&(np.abs(rate(v['speed'],step))<=.5)
        elif method=='turn':
            primary='bank';heading_rate=rate(v['heading'],step,True);bank=(v['bank']+180)%360-180
            mask=(np.abs(bank)>=amp)&(np.sign(bank)*heading_rate>=.5)
        elif method=='stall_approach':
            primary='aoa';mask=(rate(v['speed'],step)<=-amp)&(rate(v['aoa'],step)>=defaults['aoa_rate'])
        elif method=='pedal_turn':
            primary='heading';hr=rate(v['heading'],step,True);mask=(v['gs']>=0)&(v['gs']<=2)&(np.abs(v['vs'])<=.5)&(v['agl']>1)&(np.abs(hr)>=amp)
        elif method in ('accel','decel'):
            primary='speed';mask=(1 if method=='accel' else -1)*rate(v['speed'],step)>=amp
        else:raise ValueError('Unsupported maneuver method')
        last=-1
        for a,b in runs(mask):
            if (b-a)*step+1e-8<min_duration:continue
            if method=='turn':
                sgn=np.sign(bank[a])
                edge=min(5.,amp*.5)
                while a>0 and sgn*bank[a-1]>edge:a-=1
                while b<m-1 and sgn*bank[b+1]>edge:b+=1
                if a<=last:continue
                last=b
                pk=a+int(np.argmax(np.abs(bank[a:b+1])));metric=abs(bank[pk])
            elif method=='stall_approach':
                pk=a+int(np.argmax(v['aoa'][a:b+1]));metric=float(v['aoa'][pk])
            elif method=='pedal_turn':
                if np.any(np.sign(hr[a:b+1])!=np.sign(hr[a])):continue
                pk=a+int(np.argmax(np.abs(hr[a:b+1])));metric=abs(float(v['heading'][b]-v['heading'][a]))
            elif method in ('accel','decel'):
                pk=b;metric=float(v[primary][b])
            else:
                pk=(a+b)//2;metric=float(np.mean(v[primary][a:b+1]))
            evidence={};flags=[]
            if method=='turn':evidence=dict(strength=float(metric),direction=int(sgn))
            elif method=='pedal_turn':evidence=dict(strength=float(metric),direction=int(np.sign(hr[a])))
            elif method in ('accel','decel','stall_approach'):
                evidence=dict(strength=float(abs(v[primary][b]-v[primary][a])),direction=1 if method!='decel' else -1)
            if method=='stall_approach' and spec['profile']['cert']=='part25':
                decel=-rate(v['speed'],step)[a:b+1]*3600/1852
                bank_vals=v.get('bank');bank_vals=None if bank_vals is None else bank_vals[a:b+1]
                bank_mean=None if bank_vals is None or not np.isfinite(bank_vals).all() else float(np.mean(np.abs(bank_vals)))
                ref_mode='unknown'
                if bank_mean is not None and np.max(np.abs(bank_vals))<=5:ref_mode='straight-like'
                elif bank_mean is not None and np.all(np.abs(np.abs(bank_vals)-30)<=5):ref_mode='30deg-turn-like'
                evidence['procedure_reference']=dict(section='25.201(c)',speed_basis=spec['profile']['speed_basis'],
                    max_decel_kt_s=float(np.max(decel)),mean_abs_bank_deg=bank_mean,geometry=ref_mode,
                    general_rate_observation=('within_1kt_s' if np.max(decel)<=1+1e-8 else 'above_1kt_s') if spec['profile']['speed_basis']=='CAS' else 'speed_basis_unconfirmed',
                    additional_turn_rate_observation=('within_3kt_s' if np.max(decel)<=3+1e-8 else 'above_3kt_s') if ref_mode=='30deg-turn-like' and spec['profile']['speed_basis']=='CAS' else 'not_assessed')
                flags.append('25.201 procedure reference only; configuration, trim, power, CG and stall/recovery not established')
            emit(sa+a,sa+b,sa+pk,metric,primary,sa,sb,flags,**evidence)
    annotate_buildup(spec,candidates)
    candidates.sort(key=lambda r:(r['criteria_status']=='outside_target',r['start'],r['anchor']))
    return candidates,float(cov),warnings
