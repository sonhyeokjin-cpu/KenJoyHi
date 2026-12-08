"""Offline MRL workbook conversion and description-only application."""
from contextlib import closing
from io import BytesIO
from zipfile import ZipFile
import sqlite3
from pathlib import Path

MAX_FILE=25*1024*1024
MAX_ROWS=100000
MAX_COLS=256
MAX_SHEETS=100
MAX_HEADER=20
COMPOUND_UNITS={'MV_V','UV_V','V_V','DEG_C','DEG_F','M_S','M_S2','M_S_2','FT_S','FT_S2',
                'FT_S_2','KM_H','M_H','RAD_S','RAD_S2','DEG_S','DEG_S2','N_M','LB_FT','LBF_FT','IN_LB','KG_M3','KG_M_3'}


SIMPLE_UNITS={'G','MG','V','MV','UV','A','MA','UA','OHM','KOHM','HZ','KHZ','RPM','NM','N','KN','LBF','LB','KG','M','MM','CM','KM','FT','IN','DEG','RAD','C','F','DEGC','DEGF','K','PA','KPA','MPA','PSI','BAR','MBAR','S','MS','US','PCT','PERCENT','BIT','BITS','COUNT','COUNTS','RAW','BOOL','KT','KTS','KNOT','MACH','W','KW','MW'}


def clean(v):
    return '' if v is None else str(v).strip()


def normalize_rows(rows,keep_duplicates=False):
    if not isinstance(rows,list) or len(rows)>MAX_ROWS:
        raise ValueError('MRL은 최대 100,000개 행의 JSON 배열이어야 합니다.')
    result=[]; seen=set()
    for row in rows:
        if not isinstance(row,dict) or not isinstance(row.get('Param Code'),str) or not isinstance(row.get('Description'),str):
            raise ValueError('각 행에 문자열 Param Code 및 Description이 필요합니다.')
        code,desc=clean(row['Param Code']),clean(row['Description'])
        if not code or len(code)>1024 or len(desc)>8192:
            raise ValueError('빈 Param Code 또는 허용 길이를 초과한 항목이 있습니다.')
        if keep_duplicates or (code,desc) not in seen:
            seen.add((code,desc));result.append({'Param Code':code,'Description':desc})
    return result


def open_workbook(raw):
    if len(raw)>MAX_FILE:
        raise ValueError('XLSX 파일은 최대 25 MiB입니다.')
    from openpyxl import load_workbook
    with ZipFile(BytesIO(raw)) as z:
        if len(z.infolist())>10000 or sum(i.file_size for i in z.infolist())>128*1024*1024:
            raise ValueError('압축 해제된 XLSX 용량이 제한을 초과합니다.')
    wb=load_workbook(BytesIO(raw),read_only=True,data_only=True,keep_links=False)
    if len(wb.worksheets)>MAX_SHEETS:
        wb.close();raise ValueError('워크시트는 최대 100개입니다.')
    return wb


def inspect_workbook(raw):
    wb=open_workbook(raw)
    try:
        sheets=[]
        for ws in wb.worksheets:
            if ws.max_column and ws.max_column>MAX_COLS:
                raise ValueError(f'{ws.title}: 열 수가 256개를 초과합니다.')
            candidates=[]
            for index,row in enumerate(ws.iter_rows(min_row=1,max_row=MAX_HEADER,max_col=min(ws.max_column or MAX_COLS,MAX_COLS),values_only=True),1):
                labels=[{'column':j,'label':clean(v)[:300]} for j,v in enumerate(row,1) if clean(v)]
                if labels:
                    candidates.append({'row':index,'columns':labels})
            sheets.append({'name':ws.title,'headers':candidates})
        return sheets
    finally:
        wb.close()


def convert_workbook(raw,mappings,keep_duplicates=False):
    if not isinstance(mappings,list) or not mappings or len(mappings)>MAX_SHEETS:
        raise ValueError('최소 한 개 시트의 열을 지정하세요.')
    wb=open_workbook(raw)
    try:
        rows=[];seen=set();count=0
        for m in mappings:
            if not isinstance(m,dict):
                raise ValueError('잘못된 시트 설정입니다.')
            name=m.get('name'); header=m.get('row'); code=m.get('code'); desc=m.get('description')
            if not isinstance(name,str) or name not in wb.sheetnames or name in seen:
                raise ValueError('잘못되거나 중복된 시트 이름입니다.')
            if any(type(v) is not int for v in (header,code,desc)) or not 1<=header<=MAX_HEADER or not 1<=code<=MAX_COLS or not 1<=desc<=MAX_COLS or code==desc:
                raise ValueError(f'{name}: 서로 다른 두 열을 지정하세요.')
            seen.add(name);ws=wb[name]
            if ws.max_row and ws.max_row>MAX_ROWS+MAX_HEADER:
                raise ValueError(f'{name}: 행 수 제한 초과')
            for row in ws.iter_rows(min_row=header+1,max_col=max(code,desc),values_only=True):
                count+=1
                if count>MAX_ROWS:
                    raise ValueError('전체 데이터 행 수가 100,000개를 초과합니다.')
                value=clean(row[code-1])
                if value:
                    rows.append({'Param Code':value,'Description':clean(row[desc-1])})
        return normalize_rows(rows,keep_duplicates=keep_duplicates)
    finally:
        wb.close()


def match_descriptions(names,rows):
    # Exact code, known compound suffix, then unique registered code prefix.
    # Unknown compound units work without a hard-coded exhaustive unit list.
    dictionary={}
    for row in normalize_rows(rows):
        key=row['Param Code'].casefold()
        if key in dictionary and dictionary[key]!=row['Description']:
            raise ValueError('서로 다른 설명이 등록된 중복 코드: '+row['Param Code'])
        dictionary[key]=row['Description']
    matched={}; ambiguous=[]; unmatched=[]
    for name in names:
        key=name.casefold()
        if key in dictionary:
            matched[name]=dictionary[key];continue
        parts=key.split('_')
        choices=[('_'.join(parts[:i]),'_'.join(parts[i:]).upper()) for i in range(1,len(parts))
                 if '_'.join(parts[:i]) in dictionary and all(parts[i:])]
        known=[c for c,suffix in choices if suffix in COMPOUND_UNITS]
        if len(known)==1:
            matched[name]=dictionary[known[0]]
        elif not known and len(choices)==1:
            matched[name]=dictionary[choices[0][0]]
        elif not known and parts[-1].upper() in SIMPLE_UNITS and '_'.join(parts[:-1]) in dictionary:
            matched[name]=dictionary['_'.join(parts[:-1])]
        elif choices:
            ambiguous.append(name)
        else:
            unmatched.append(name)
    return matched,ambiguous,unmatched


def apply_descriptions(path,rows,ensure_config):
    if not Path(path).is_file():
        raise ValueError('먼저 데이터를 불러오세요.')
    # Validate all entries before schema preparation or updates.
    with closing(sqlite3.connect(path)) as conn:
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='parameters'").fetchone():
            raise ValueError('먼저 데이터를 불러오세요.')
        names=[r[0] for r in conn.execute('SELECT name FROM parameters')]
    if not names:
        raise ValueError('먼저 데이터를 불러오세요.')
    matched,ambiguous,unmatched=match_descriptions(names,rows)
    ensure_config()
    with closing(sqlite3.connect(path)) as conn,conn:
        conn.execute('BEGIN IMMEDIATE')
        for name,description in matched.items():
            result=conn.execute('UPDATE parameter_config SET description=? WHERE parameter_name=?',(description,name))
            if not result.rowcount:
                conn.execute("INSERT INTO parameter_config (parameter_name,description,type) VALUES (?,?,'Raw')",(name,description))
    return dict(matched=len(matched),ambiguous=ambiguous,unmatched=unmatched,total=len(names))


def review_matches(names,rows):
    """Read-only preview. Suggestions never mutate source labels or apply implicitly."""
    from collections import defaultdict
    from difflib import SequenceMatcher
    import re
    rows=normalize_rows(rows,keep_duplicates=True)
    grouped=defaultdict(list)
    for i,r in enumerate(rows):grouped[r['Param Code'].casefold()].append(i)
    duplicates=[ids for ids in grouped.values() if len(ids)>1]
    unique=[rows[ids[0]] for ids in grouped.values()]
    matched,ambiguous,unmatched=match_descriptions(names,unique)
    # A conflicting group is never presented as an authoritative match.
    canonical=lambda s:re.sub(r'[-‐‑‒–—−_]+','_',s.casefold())
    by_key=defaultdict(list);by_prefix=defaultdict(list)
    for n in names:
        key=canonical(n);by_key[key].append(n);by_prefix[key[:3]].append(n)
    def suggest(code):
        key=canonical(code)
        pool=set(by_key.get(key,()))
        # Known unit suffixes, including compound suffixes.
        for suffix in SIMPLE_UNITS|COMPOUND_UNITS:pool.update(by_key.get(key+'_'+suffix.lower(),()))
        # Bounded fuzzy fallback, never an automatic match.
        if not pool:pool.update(by_prefix.get(key[:3],())[:500])
        ranked=sorted(((1. if canonical(n)==key else
             .98 if canonical(n).startswith(key+'_') and canonical(n)[len(key)+1:].upper() in SIMPLE_UNITS|COMPOUND_UNITS
             else SequenceMatcher(None,key,canonical(n),autojunk=False).ratio(),n) for n in pool),
             key=lambda v:(-v[0],v[1]))
        return [dict(name=n,score=round(s,3)) for s,n in ranked[:5] if s>=.6]
    # Show candidate rows for unmatched/ambiguous source codes only, with paging
    # performed by the client. Cap returned suggestions explicitly.
    used=set()
    dictionary={r['Param Code'].casefold():r['Description'] for r in unique}
    for n in matched:
        key=n.casefold()
        if key in dictionary:used.add(key);continue
        parts=key.split('_')
        # Include possible prefixes for display; ambiguities remain visible below.
        for i in range(1,len(parts)):
            k='_'.join(parts[:i])
            if k in dictionary and dictionary[k]==matched[n]:used.add(k)
    ambiguous_candidates=[]
    for name in ambiguous[:2000]:
        parts=name.casefold().split('_')
        ids=[i for k in range(1,len(parts)) for i in grouped.get('_'.join(parts[:k]),())]
        ambiguous_candidates.append(dict(channel=name,indices=ids[:20]))
    issues=[i for i,r in enumerate(rows) if r['Param Code'].casefold() not in used]
    suggestions=[dict(index=i,candidates=suggest(rows[i]['Param Code'])) for i in issues[:2000]]
    return dict(duplicates=duplicates,matched=len(matched),total=len(names),ambiguous=ambiguous,
                unmatched=unmatched,issues=issues,suggestions=suggestions,suggestion_limit=2000,ambiguous_candidates=ambiguous_candidates)


def review_file(path,rows):
    if not Path(path).is_file():return review_matches([],rows)
    with closing(sqlite3.connect(path)) as c:
        exists=c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='parameters'").fetchone()
        names=[r[0] for r in c.execute('SELECT name FROM parameters ORDER BY name')] if exists else []
    return review_matches(names,rows)
