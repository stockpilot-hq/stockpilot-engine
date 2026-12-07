import json, re, sys
base='/tmp/claude-1001/proto/data/'
mk=json.load(open(base+'payload_market.json'))['sections']
ev=json.load(open(base+'payload_events.json'))['sections']['events']['body']['events']
shards={33:'HDFCBANK',126:'ICICIBANK',40:['RELIANCE','KMGMILK'],52:'TATASTEEL',54:'TCS'}
want={'HDFCBANK':('holding',33),'ICICIBANK':('holding',126),'RELIANCE':('holding',40),'TATASTEEL':('watch',52),'TCS':('idea',54),'KMGMILK':('watch',40)}
sh={n:json.load(open(base+f'stock_shard.{n}.json')) for n in (33,126,40,52,54)}
stories={}
def add(s,rank):
    sid=s['id']
    o=stories.setdefault(sid,{'id':sid,'t':s['title'],'src':s['source'],'at':s['published_at'],'rg':s['region'],'k':s['kind'],'w':s['weight'],'f':round(s['fade'],4),'l':s['link'],'sec':s.get('sector'),'st':{}, 'rank':rank})
    for x in s['stocks']:
        o['st'][x['symbol']]={'n':x['name'],'d':x['direction'],'y':x['why_en']}
    o['rank']=min(o['rank'],rank)
for i,s in enumerate(mk['news']['body']['stories']): add(s,i)
for sym,(role,n) in want.items():
    for s in sh[n][sym].get('news',{}).get('stories',[]): add(s,500+int(100-s['fade']*100))
top=[s for s in mk['news']['body']['stories'][:40]]
topids=[s['id'] for s in top]
# archive: ranks 41-100 not otherwise used by stocks; sample dates
arch_dates=['2026-12-03','2026-12-02','2026-12-01','2026-11-30','2026-11-27']
rest=[s for s in mk['news']['body']['stories'][40:100]]
archive=[]
for i,s in enumerate(rest):
    d=arch_dates[i*len(arch_dates)//len(rest)]
    hh=10+(i*7)%9; mm=(i*13)%60
    a={'id':s['id'],'t':s['title'],'src':s['source'],'at':f'{d}T{hh:02d}:{mm:02d}:00+05:30','rg':s['region'],'k':s['kind'],'w':s['weight'],'l':s['link'],'st':{x['symbol']:{'n':x['name'],'d':x['direction'],'y':x['why_en']} for x in s['stocks']},'sec':s.get('sector')}
    archive.append(a)
# keep only: payload top40 + shard stories as "recent"
recent=[stories[i] for i in stories if i in set(topids) or stories[i]['rank']>=500]
for r in recent:
    r['top']=1 if r['id'] in set(topids) else 0
    r.pop('rank',None)
# mood
ix={i['name']:i for i in mk['indices']['body']['indices']}
pick=['Nifty 50','Nifty Bank','Nifty IT','Nifty Midcap 100','NIFTY Smallcap 100','India VIX']
indices=[{'n':p,'c':ix[p]['close'],'p':ix[p]['change_pct']} for p in pick if p in ix]
mood={'idx':indices,'flows':mk['flows']['body']['days'][0],'flows_prev':mk['flows']['body']['days'][1],
 'breadth':mk['indices']['body']['breadth'],
 'gain':[{'s':m['symbol'],'n':m['name'],'p':m['change_pct'],'c':m['close'],'t':m['turnover_cr']} for m in mk['movers']['body']['gainers'][:8]],
 'lose':[{'s':m['symbol'],'n':m['name'],'p':m['change_pct'],'c':m['close'],'t':m['turnover_cr']} for m in mk['movers']['body']['losers'][:8]],
 'sectors':[{'n':s['name'].replace('Nifty ',''),'p':s['d1']} for s in mk['sector']['body']['sectors']]}
# stocks
stocks={}
for sym,(role,n) in want.items():
    e=sh[n][sym]; c=e['chart']
    stocks[sym]={'sym':sym,'role':role,'name':e['head']['name'].replace(' Limited','').replace(' LTD.','').title() if sym=='KMGMILK' else e['head']['name'].replace(' Limited',''),
     'ex':e['head']['exchange'],'isin':e['head']['isin'],'close':e['head']['close'],'prev':e['head']['prev_close'],'deliv':e['head']['delivery_pct'],
     'd':c['d'],'c':c['c'],'h':c['h'],'l':c['l'],'v':c['v'],'news':[s['id'] for s in e.get('news',{}).get('stories',[])],
     'verdict_real':e['call']['verdict'],'why_none':e['call']['sentences'][0]['en']}
isins={s['isin']:k for k,s in stocks.items()}
filings={}
for x in ev:
    if x['isin'] in isins: filings.setdefault(isins[x['isin']],[]).append({'h':x['headline'],'k':x['kind'],'at':x['disclosed_at'],'u':x['url'],'s':x['summary']})
evs=[{'id':x['id'],'h':x['headline'],'k':x['kind'],'at':x['disclosed_at'],'u':x['url'],'s':x['summary']} for x in ev[:18]]
secs=mk['news']['body']['sectors']
for k,s in stocks.items():
    s['sector']='Information Technology' if k=='TCS' else next((n for n,v in secs.items() if k in v),None)
msec={}
for m in mood['gain']+mood['lose']:
    m['sector']=next((n for n,v in secs.items() if m['s'] in v),None)
D={'now':'2026-12-07T21:30:00+05:30','recent':recent,'archive':archive,'mood':mood,'stocks':stocks,'filings':filings,'events':evs}
js=json.dumps(D,separators=(',',':'),ensure_ascii=False).replace('</','<\\/')
tpl=open('/tmp/claude-1001/proto/build/template2.html').read()
open('/tmp/claude-1001/proto/index.html','w').write(tpl.replace('__DATA__',js))
print(len(js), {k:len(v) for k,v in filings.items()}, len(recent), len(archive))
