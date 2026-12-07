"""Read-only, bounded Flight Review tool contracts; no arbitrary execution."""
from . import flight_review as core

TOOLS={
    'statistics': 'Single channel native statistics for an evidence interval',
    'spectrum': 'Existing Welch PSD for a bounded contiguous interval',
    'capture': 'Existing bounded native plot JPEG',
    'compare': 'Same channel statistics for two evidence intervals',
    'search_channels': 'Search only card-approved channel names',
    'get_context': 'Review range, approved channels and coverage',
    'find_intervals': 'Search observed test-point/phase candidates by label',
    'find_exceedances': 'Search observed limit/vibration events by label or channel',
    'batch_statistics': 'Native statistics for up to 4 channels and 2 evidence IDs',
    'compare_intervals': 'Native statistics for one channel and 2 evidence IDs',
    'inspect_event': 'Native statistics for up to 4 channels at one evidence interval',
}
LOOKUP={'search_channels','get_context','find_intervals','find_exceedances'}


def validate(p,result):
    if not isinstance(p,dict) or p.get('action') not in TOOLS:raise ValueError('Unsupported read-only tool')
    action=p['action'];allowed=set(core.used_channels(result['card']))
    if action in LOOKUP:
        q=p.get('query','')
        if not isinstance(q,str) or len(q)>200:raise ValueError('Invalid search query')
        return action,[],[],q.strip()
    if action in ('batch_statistics','inspect_event'):
        channels=p.get('channels')
        if not isinstance(channels,list) or not 1<=len(channels)<=4:raise ValueError('Select 1–4 channels')
        ids=p.get('evidence_ids')
        if not isinstance(ids,list) or not 1<=len(ids)<=(1 if action=='inspect_event' else 2):raise ValueError('Select valid evidence intervals')
    else:
        channels=[p.get('channel')]
        ids=[p.get('evidence_id')]+([p.get('other_id')] if action in ('compare','compare_intervals') else [])
    index=core.evidence_index(result)
    if any(not isinstance(c,str) or c not in allowed for c in channels):raise ValueError('Select an approved channel')
    if any(not isinstance(i,str) or i not in index for i in ids):raise ValueError('Unknown evidence ID')
    return action,list(dict.fromkeys(channels)),list(dict.fromkeys(ids)),''


def lookup(action,q,result):
    q=q.casefold()
    def match(*values):return not q or any(q in str(v).casefold() for v in values)
    if action=='search_channels':
        rows=[dict(channel=n) for n in core.used_channels(result['card']) if match(n)]
    elif action=='get_context':
        rows=[dict(range=result['range'],incomplete=result['incomplete'],coverage=result['coverage'])]
    elif action=='find_intervals':
        rows=[{k:r[k] for k in ('id','label','start','end','duration','status')} for g in ('points','phases') for p in result[g] for r in p['candidates'] if match(r['label'],r['id'])]
    else:
        rows=[{k:r.get(k) for k in ('id','label','channel','kind','start','end','peak','threshold','unit')} for r in result['events'] if match(r['label'],r['channel'],r['id'])]
    return dict(results=rows[:30],total_matches=len(rows),omitted=max(0,len(rows)-30),
                source_detail_omissions=result['omitted_details'])
