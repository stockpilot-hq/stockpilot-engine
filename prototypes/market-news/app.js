const D=__DATA__;
const NOW=Date.parse(D.now);
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inr=(n,d)=>'Rs '+Number(n).toLocaleString('en-IN',{minimumFractionDigits:d||0,maximumFractionDigits:d==null?2:d});
const cr=n=>'Rs '+Math.round(n).toLocaleString('en-IN')+' cr';
const pct=p=>(p>0?'+':'')+p.toFixed(2)+'%';
const cl=v=>v>0?'up':v<0?'down':'';
const SYM=D.stocks;
const ROLE={holding:'Holding',watch:'Watching',idea:'Idea'};
const RAIL={holding:'var(--hold)',watch:'var(--watch)',idea:'var(--idea)'};
const DIR={good:'Good for it',bad:'Bad for it',mixed:'Mixed'};
const VARS=[['a1','A1 Rail and rows','m'],['a2','A2 Tiles and list','m'],['a3','A3 Expandable and banners','m'],['sa','Stock pane A','s'],['sb','Stock pane B (no view)','s']];
const S={v:'a1',tab:'today',order:'ranked',sel:null,range:'1Y',q:'',open:{HDFCBANK:1,ICICIBANK:1,TCS:1,RELIANCE:0,TATASTEEL:0}};
const stories={};D.recent.forEach(s=>stories[s.id]=s);D.archive.forEach(s=>stories[s.id]=s);
const filingsAll={};D.events.forEach(e=>filingsAll[e.id]=e);
function ago(at){const m=Math.max(0,Math.floor((NOW-Date.parse(at))/60000));return m<1?'just now':m<60?m+' min ago':m<1440?Math.floor(m/60)+' h ago':Math.floor(m/1440)+' d ago'}
function dstr(d){return new Date(d.length>10?d:d+'T12:00:00+05:30').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'})}
function rng(str){let h=1779033703^str.length;for(let i=0;i<str.length;i++){h=Math.imul(h^str.charCodeAt(i),3432918353);h=h<<13|h>>>19}let a=h>>>0;return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
/* sample walk that ends with today's move */
function walk(name,n,lastPct){const r=rng(name);let v=100,a=[100];for(let i=1;i<n;i++){v*=1+(r()-.5)*.012+.0004;a.push(v)}const f=a[n-1]/(1+lastPct/100);const k=f/a[n-2];return a.map((x,i)=>i===n-1?a[n-2]*(1+lastPct/100):x)}
function spark(vals,o){o=o||{};const W=o.w||100,H=o.h||30,p=3;const mn=Math.min(...vals),mx=Math.max(...vals);const X=i=>p+i/(vals.length-1)*(W-2*p),Y=v=>p+(1-(v-mn)/((mx-mn)||1))*(H-2*p);
  const col=o.col||(vals[vals.length-1]>=vals[0]?'var(--gain)':'var(--loss)');const d=vals.map((v,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1)).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}L${X(vals.length-1)} ${H}L${X(0)} ${H}Z" fill="${col}" opacity=".12"/><path d="${d}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="${X(vals.length-1)}" cy="${Y(vals[vals.length-1])}" r="2.4" fill="${col}"/></svg>`}
const stockSpark=sym=>{const c=SYM[sym].c;return c.slice(-60)};
/* ---- topics and icons ---- */
const ICON={
 globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
 rate:'<path d="M4 18V9M10 18V5M16 18v-7M22 18H2"/>',
 bank:'<path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"/>',
 chip:'<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',
 oil:'<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>',
 metal:'<path d="M3 17l3-9h12l3 9zM8 8l-2 9M16 8l2 9"/>',
 car:'<path d="M4 15l2-6h12l2 6v3H4zM4 15h16"/><circle cx="8" cy="18" r="1.5"/><circle cx="16" cy="18" r="1.5"/>',
 pill:'<rect x="4" y="9" width="16" height="6" rx="3" transform="rotate(-35 12 12)"/><path d="M10 7.5l4 4"/>',
 home:'<path d="M4 11l8-7 8 7M6 10v10h12V10"/>',
 trend:'<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>',
 doc:'<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/>'};
const ico=k=>`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
function topicOf(s){const t=s.t+' '+(s.sec||'');
  if(/RBI|repo|inflation|\bFed\b|ECB|budget|GST|tariff|central bank|policy|rate cut|rate hike|interest rate/i.test(t))return{k:'policy',l:'Rates and policy',c:'--tk-policy',i:'rate'};
  if(/\bIT\b|tech|TCS|Infosys|software|\bAI\b|chip|semiconductor/i.test(t))return{k:'tech',l:'Technology',c:'--tk-tech',i:'chip'};
  if(/bank|loan|lending|HDFC|ICICI|SBI|Financial/i.test(t))return{k:'bank',l:'Banks and finance',c:'--tk-bank',i:'bank'};
  if(/\boil\b|crude|Reliance|gas|energy|Oil Gas|petrol/i.test(t))return{k:'energy',l:'Oil and energy',c:'--tk-energy',i:'oil'};
  if(/steel|metal|mining|copper|aluminium|Metals/i.test(t))return{k:'metal',l:'Metals',c:'--tk-metal',i:'metal'};
  if(/\bauto\b|car\b|cars\b|vehicle|EV\b|Automobile|Maruti|Tata Motors/i.test(t))return{k:'auto',l:'Autos',c:'--tk-auto',i:'car'};
  if(/pharma|drug|health|hospital|Healthcare/i.test(t))return{k:'health',l:'Health',c:'--tk-health',i:'pill'};
  if(/realty|real estate|housing|property/i.test(t))return{k:'realty',l:'Property',c:'--tk-realty',i:'home'};
  if(/result|earnings|quarter|profit|revenue|Q[1-4]/i.test(t))return{k:'results',l:'Results',c:'--tk-results',i:'doc'};
  if(/Sensex|Nifty|stock market|shares|market/i.test(t))return{k:'markets',l:'Markets',c:'--tk-markets',i:'trend'};
  return s.rg==='world'?{k:'world',l:'World',c:'--tk-world',i:'globe'}:{k:'markets',l:'Markets',c:'--tk-markets',i:'trend'}}
const tcol=s=>`style="--tc:var(${topicOf(s).c})"`;
/* ---- sample call and fundamentals (not real: production has no views yet) ---- */
const SAMPLE={
HDFCBANK:{verdict:'Hold',chance:58,lo:820,hi:930,s1:'Hold. The bank is sound, but there is no strong reason to add or sell today.',
 pro:['Bank lending rates are rising, which can lift what the bank earns on each loan.','The price sits close to its 200-day average, a level where it has held before.'],
 con:['Analysts talk about margin pressure and questions over leadership.','Loan demand can slow when borrowing becomes dearer.'],
 chg:['A close below Rs 820 would move us to Trim.','Strong loan growth in the next results would move us to Add.'],
 res:[['Sep 2026',96000,19100,6,8],['Jun 2026',94200,18500,5,7],['Mar 2026',92100,18300,5,6],['Dec 2025',90400,17800,4,3]],
 kn:{mcap:1336000,pe:19,pel:15,peh:24,ind:18,eps:45.7,sgq:6,pgq:8,promo:null,insid:0.1},filings:[['Board meeting on results','Results','2026-11-04'],['Change in senior management','Management','2026-10-12']]},
ICICIBANK:{verdict:'Add',chance:64,lo:1560,hi:1790,s1:'Add. Profits are growing steadily and the price has room to move up.',
 pro:['Profit has grown faster than sales for four quarters in a row.','Higher lending rates can widen margins for banks that borrow cheaply.'],
 con:['The price is only 1% below its recent high, so a short pause is likely.','Loan demand can slow if rates keep rising.'],
 chg:['A close below Rs 1,560 would move us to Hold.','A drop in profit next quarter would move us to Hold.'],
 res:[['Sep 2026',58400,12900,10,13],['Jun 2026',56900,12400,9,12],['Mar 2026',55200,12000,9,11],['Dec 2025',53800,11600,8,10]],
 kn:{mcap:1180000,pe:18,pel:15,peh:24,ind:18,eps:68.9,sgq:10,pgq:13,promo:null,insid:0.2},filings:[['Outcome of board meeting','Board meeting','2026-11-01']]},
RELIANCE:{verdict:'Trim',chance:41,lo:1210,hi:1420,s1:'Trim. The price has run ahead of profit; sell a small part and keep the rest.',
 pro:['The retail and phone businesses keep growing every quarter.'],
 con:['The oil business earns less when oil prices fall.','The price is above what the last four years of profit would suggest.'],
 chg:['A price above Rs 1,420 on strong results would move us back to Hold.','A fall below Rs 1,210 would move us to Sell.'],
 res:[['Sep 2026',251000,18800,6,4],['Jun 2026',244000,18300,5,3],['Mar 2026',261000,19400,7,5],['Dec 2025',239000,17900,4,1]],
 kn:{mcap:1812000,pe:24,pel:12,peh:20,ind:16,eps:56.5,sgq:6,pgq:4,promo:[50.3,0],insid:50.3},filings:[['Reliance Retail fund raise approved','Board meeting','2026-10-28']]},
TATASTEEL:{verdict:'Buy',chance:61,lo:150,hi:185,s1:'Buy. Steel prices are firming and the price is still below its yearly average.',
 pro:['Steel prices have started to rise after a weak summer.','The price is below its 200-day average, which is cheap by its own history.'],
 con:['Steel demand in Europe is still weak.','Debt is high, so a slow quarter hurts more.'],
 chg:['A close below Rs 150 would move us to Hold.','Two good quarters in a row would move us to Add.'],
 res:[['Sep 2026',58200,1900,2,35],['Jun 2026',56100,1100,1,-8],['Mar 2026',57400,900,-1,-20],['Dec 2025',55300,600,-3,-30]],
 kn:{mcap:202000,pe:15,pel:9,peh:16,ind:12,eps:10.8,sgq:2,pgq:35,promo:[33.2,-0.1],insid:33.2},filings:[['Change in senior management','Management','2026-11-12']]},
TCS:{verdict:'Hold',chance:55,lo:2480,hi:2830,s1:'Hold. Tech shares jumped this week; wait for a calmer price before adding.',
 pro:['Tech shares are at a 10-month high after worries about AI eased.','The company pays out most of its profit as dividends.'],
 con:['The price has risen about 5% in two days, so a dip is likely.','Customers are still careful about new tech spending.'],
 chg:['A fall to Rs 2,480 would move us to Buy.','A rise above Rs 2,830 without better results would move us to Trim.'],
 res:[['Sep 2026',66500,12600,5,4],['Jun 2026',64800,12200,4,3],['Mar 2026',64100,12400,5,6],['Dec 2025',63300,12100,4,5]],
 kn:{mcap:964000,pe:24,pel:20,peh:28,ind:24,eps:134,sgq:5,pgq:4,promo:[71.8,0],insid:71.8},filings:[['Interim dividend declared','Board meeting','2026-10-09']]}
};
function callOf(sym){const sm=SAMPLE[sym];if(!sm)return null;const c=SYM[sym].close;const mid=sm.lo+(sm.hi-sm.lo)*(.35+.3*sm.chance/100);
  return{lo:sm.lo,hi:sm.hi,mid:Math.round(mid),rise:Math.round(sm.hi*1.03),sell:Math.round(sm.lo*.96),up:Math.round(c*1.07),down:Math.round(c*.93)}}
/* ---- shared helpers ---- */
const own=sym=>SYM[sym]&&SYM[sym].role;
function chip(sym){const r=own(sym);if(!r)return `<span class="chip sector" title="Not in the example set">${esc(sym)}</span>`;
  return `<span class="chip ${r}" data-sel="stock:${sym}" role="button" tabindex="-1"><span class="dot"></span>${esc(SYM[sym].name.split(' ')[0].replace(/bank$/i,' Bank'))} <span style="font-weight:500">${ROLE[r]}</span></span>`}
function chipsFor(s){const k=Object.keys(s.st||{});let h=k.slice(0,5).map(chip).join('');if(k.length>5)h+=`<span class="chip sector">+${k.length-5} more</span>`;
  if(!k.length)h=`<span class="chip sector">${s.sec?esc(s.sec):s.rg==='world'?'World, no stock named':'Whole market'}</span>`;return h}
const dirOf=s=>{const ks=Object.values(s.st||{});if(!ks.length)return null;const c={good:0,bad:0,mixed:0};ks.forEach(x=>c[x.d]++);return c.bad&&!c.good?'bad':c.good&&!c.bad?'good':'mixed'};
function sortStrong(a){return [...a].sort((x,y)=>(y.w-x.w)||((y.f||0)-(x.f||0))||(Date.parse(y.at)-Date.parse(x.at)))}
const tops=()=>D.recent.filter(s=>s.top);
const ordered=a=>S.order==='latest'?[...a].sort((x,y)=>Date.parse(y.at)-Date.parse(x.at)):sortStrong(a);
function verdictOf(sym){return S.v==='sb'?'No view yet':SAMPLE[sym]?SAMPLE[sym].verdict:'No view yet'}
const vcls=v=>'v-'+v.split(' ')[0];
function storyRow(s,o){o=o||{};const sy=o.sym;const e=sy&&s.st[sy];const d=e?e.d:dirOf(s);const why=e?e.y:Object.values(s.st||{})[0]?.y;
  return `<div class="row" data-sel="story:${s.id}"><div class="t">${s.w===2&&!o.nobig?'<span class="big">Big story</span> ':''}${esc(s.t)}</div>
  <div class="meta"><span>${esc(s.src)}</span><span>${ago(s.at)}</span>${d?`<span class="dirp ${d}">${DIR[d]}</span>`:''}</div>
  ${why&&!o.nowhy?`<div class="why">${esc(why)}</div>`:''}${o.nochips?'':`<div class="chips">${chipsFor(s)}</div>`}</div>`}
function flatRow(s){const tp=topicOf(s);const d=dirOf(s);
  return `<div class="flat" data-sel="story:${s.id}" ${tcol(s)}><span class="tic">${ico(tp.i)}</span><div style="min-width:0"><div class="reg">${s.rg==='world'?'World':'India'} . ${tp.l}</div><div class="t">${s.w===2?'<span class="big">Big story</span> ':''}${esc(s.t)}</div><div class="meta" style="font-size:12px;color:var(--tx2);display:flex;gap:6px;flex-wrap:wrap;margin-top:2px"><span>${esc(s.src)}</span><span>${ago(s.at)}</span>${d?`<span class="dirp ${d}">${DIR[d]}</span>`:''}</div><div class="chips">${chipsFor(s)}</div></div></div>`}
function banner(s){const tp=topicOf(s);const d=dirOf(s);
  return `<div class="banner" data-sel="story:${s.id}" ${tcol(s)}><div class="bt"><span class="tic" style="width:40px;height:40px">${ico(tp.i)}</span><div style="min-width:0"><div class="reg">${s.rg==='world'?'World':'India'} . ${tp.l} . ${ago(s.at)}</div><div class="t">${esc(s.t)}</div><div class="meta" style="font-size:12px;color:var(--tx2);margin-top:3px">${esc(s.src)} ${d?`<span class="dirp ${d}">${DIR[d]}</span>`:''} ${s.w===2?'<span class="big">Big story</span>':''}</div><div class="chips">${chipsFor(s)}</div></div></div></div>`}
function compact(s){const tp=topicOf(s);return `<div class="cmp" data-sel="story:${s.id}" ${tcol(s)}><span class="reg" style="min-width:42px">${s.rg==='world'?'World':'India'}</span><span class="ct" title="${esc(s.t)}">${esc(s.t)}</span><span class="cm">${ago(s.at)}</span></div>`}
function stockData(s){const st=sortStrong(s.news.map(i=>stories[i]).filter(Boolean));const mv=(s.close-s.prev)/s.prev*100;const c={good:0,bad:0,mixed:0};st.forEach(x=>c[(x.st[s.sym]||{}).d||'mixed']++);
  const sum=!st.length?'No news about this stock today.':`${st.length} stor${st.length>1?'ies':'y'} today: ${c.good} good, ${c.bad} bad, ${c.mixed} mixed for it.`;return{st,mv,sum}}
const myStocks=()=>Object.values(SYM).filter(s=>s.sym!=='KMGMILK').map(s=>({s,...stockData(s)})).sort((a,b)=>(b.st.length?b.st[0].w*100+b.st[0].f*10:0)-(a.st.length?a.st[0].w*100+a.st[0].f*10:0));
const vchipH=(sym)=>{const v=verdictOf(sym);return `<span class="vchip ${vcls(v)}" style="font-size:12px;padding:1px 10px">${v}</span>`};
/* ---- market mood ---- */
function moodHtml(){const m=D.mood;
  const idx=[...m.idx].sort((a,b)=>Math.abs(b.p)-Math.abs(a.p));
  const icards=idx.map(i=>{const vs=walk(i.n,30,i.p);const vix=i.n==='India VIX';return `<div class="icard"><div class="nm">${esc(i.n)}</div><div class="lv num">${i.c.toLocaleString('en-IN',{maximumFractionDigits:2})}</div><span class="pill ${vix?(i.p<0?'up':'down'):(i.p>=0?'up':'down')}">${pct(i.p)}</span>${spark(vs,{col:i.p>=0?'var(--gain)':'var(--loss)'})}</div>`}).join('');
  const f=m.flows,fp=m.flows_prev;
  const flow=(nm,k)=>{const x=f[k];const mx=Math.max(x.buy,x.sell);const net=x.net;const w=net>=0?'bought':'sold';
    return `<div><div class="who"><span>${nm}</span><span class="${cl(net)}">${net>=0?'+':'-'}${Math.abs(net).toLocaleString('en-IN',{maximumFractionDigits:0})} cr net</span></div>
    <div class="pair"><div class="bar b"><i style="width:${x.buy/mx*100}%"></i></div><div class="lab"><span>Bought ${cr(x.buy)}</span></div><div class="bar s"><i style="width:${x.sell/mx*100}%"></i></div><div class="lab"><span>Sold ${cr(x.sell)}</span></div></div>
    <div class="plain" style="margin-top:0">${nm.split(' (')[0]} ${w} ${cr(Math.abs(net))} more than they ${net>=0?'sold':'bought'} today.</div></div>`};
  const fl=[['Foreign funds (FII)','fii'],['Indian funds (DII)','dii']].sort((a,b)=>Math.abs(f[b[1]].net)-Math.abs(f[a[1]].net));
  const dv=(l,title,col)=>{const mx=Math.max(...l.map(x=>Math.abs(x.p)));return `<div><h4>${title}</h4>${l.map(x=>`<div class="dvrow"><span title="${esc(x.n)}">${esc(x.s)}</span><span class="bt"><i style="width:${Math.abs(x.p)/mx*100}%;background:${col}"></i></span><span class="pv ${cl(x.p)} num">${pct(x.p)}</span></div>`).join('')}</div>`};
  const gain=[...m.gain].sort((a,b)=>b.p-a.p).slice(0,6),lose=[...m.lose].sort((a,b)=>a.p-b.p).slice(0,6);
  const sec=[...m.sectors].sort((a,b)=>b.p-a.p);const mxs=Math.max(...sec.map(x=>Math.abs(x.p)));
  const heat=sec.map(x=>{const a=Math.round(18+Math.abs(x.p)/mxs*52);const c=x.p>=0?'var(--gain)':'var(--loss)';return `<div class="hc" style="background:color-mix(in srgb,${c} ${a}%,var(--surf))"><span class="hn">${esc(x.n)}</span><span class="hv num">${pct(x.p)}</span></div>`}).join('');
  return `<details open><summary>Market mood today <span class="muted" style="font-weight:400;font-size:13px">${m.breadth.advances} shares up, ${m.breadth.declines} down</span><svg class="chev ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg></summary>
  <div class="mgrid">
  <div class="mb i"><h3>Indices</h3><div class="sortnote">Sorted by: biggest move first. <span class="sample">trend lines are sample</span></div><div class="icards">${icards}</div></div>
  <div class="mb f"><h3>Who bought and sold</h3><div class="sortnote">Sorted by: larger net flow first. Rs crore, real figures for ${dstr(f.date)}.</div><div class="fl">${fl.map(x=>flow(x[0],x[1])).join('')}</div></div>
  <div class="mb m"><h3>Biggest movers</h3><div class="sortnote">Sorted by: biggest percent move first. Shares with under Rs 1 cr traded are left out.</div><div class="dv">${dv(gain,'Up',"var(--gain)")}${dv(lose,'Down',"var(--loss)")}</div></div>
  <div class="mb s"><h3>Sectors</h3><div class="sortnote">Sorted by: best to worst move today.</div><div class="heat">${heat}</div></div></div></details>`}
/* ---- list per variant ---- */
function toolsHtml(){const m=VARS.find(v=>v[0]===S.v)[2]==='m';
  if(!m)return `<div class="tools"><b>Stocks we follow</b><span class="ex">example</span><span class="spacer"></span><span class="muted" style="font-size:12px">Up/down keys step the list</span></div>`;
  return `<div class="tools"><div class="seg" role="group" aria-label="Part"><button type="button" data-tab="today" aria-pressed="${S.tab==='today'}">Today</button><button type="button" data-tab="archive" aria-pressed="${S.tab==='archive'}">Archive</button></div>
   ${S.tab==='today'?`<div class="seg" role="group" aria-label="Order"><button type="button" data-order="ranked" aria-pressed="${S.order==='ranked'}">Strongest first</button><button type="button" data-order="latest" aria-pressed="${S.order==='latest'}">Latest</button></div>`:''}
   ${S.tab==='archive'?`<input class="search" id="q" type="search" placeholder="Search old stories" value="${esc(S.q)}" aria-label="Search the archive">`:''}</div>`}
function archiveHtml(){const q=S.q.trim().toLowerCase();const by={};
  D.archive.filter(s=>!q||(s.t+' '+s.src+' '+Object.keys(s.st).join(' ')).toLowerCase().includes(q)).forEach(s=>{(by[s.at.slice(0,10)]=by[s.at.slice(0,10)]||[]).push(s)});
  const days=Object.keys(by).sort().reverse();
  return `<div class="arch"><div class="empty">Stories older than 2 trading days. <span class="sample">sample dates</span> Live data holds only today so far, so these are today's lower-ranked stories with older dates.</div>`+
   (days.length?days.map(d=>`<div class="day">${dstr(d)} <span class="muted" style="font-weight:400;font-size:12px">${by[d].length} stories</span></div>${sortStrong(by[d]).map(s=>S.v==='a3'?compact(s):S.v==='a2'?compact(s):flatRow(s)).join('')}`).join(''):`<div class="empty">No old story matches "${esc(S.q)}".</div>`)+`</div>`}
function region(rg,fn){return ordered(tops().filter(s=>s.rg===rg)).slice(0,10).map(fn).join('')}
function a1(){
  const cards=myStocks().map(({s,st,mv,sum})=>{const show=(S.order==='latest'?[...st].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)):st).slice(0,3);
   return `<div class="scard" data-card="${s.sym}" style="--rail:${RAIL[s.role]}"><div class="sh" data-sel="stock:${s.sym}"><b>${esc(s.name)}</b><span class="chip ${s.role}" style="cursor:inherit"><span class="dot"></span>${ROLE[s.role]}</span>${vchipH(s.sym)}<span class="spacer"></span><span class="num">${inr(s.close)}</span><span class="num ${cl(mv)}">${pct(mv)}</span></div><div class="sum">${sum}</div>${show.map(x=>storyRow(x,{sym:s.sym,nochips:1})).join('')}${st.length>3?`<div class="more">+${st.length-3} more in the stock pane</div>`:''}</div>`}).join('');
  return `<div class="v1"><div class="sech">Your stocks <span class="ex">example</span><span class="sub">Verdict chips are sample</span></div>${cards}
   <div class="sech">India <span class="sub">Headlines, strongest first</span></div>${region('india',flatRow)}<div class="sech">World <span class="sub">Headlines, strongest first</span></div>${region('world',flatRow)}</div>`}
function a2(){
  const tiles=myStocks().map(({s,st,mv})=>{const t=st[0];return `<div class="tile2" data-sel="stock:${s.sym}" data-card="${s.sym}"><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><b>${esc(s.name.split(' ').slice(0,2).join(' '))}</b><span class="chip ${s.role}" style="cursor:inherit;padding:0 8px"><span class="dot"></span>${ROLE[s.role]}</span></div>
   <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="num" style="font-size:18px;font-weight:700">${inr(s.close)}</span><span class="num ${cl(mv)}" style="font-weight:700">${pct(mv)}</span></div>${spark(stockSpark(s.sym),{h:28})}
   <div style="display:flex;gap:6px;align-items:center">${vchipH(s.sym)}<span class="muted" style="font-size:12px">${st.length} stor${st.length===1?'y':'ies'}</span></div><div class="hl">${t?esc(t.t):'No news about this stock today.'}</div></div>`}).join('');
  return `<div class="zone1"><div class="sech">Your stocks <span class="ex" style="background:var(--surf)">example</span><span class="sub">Tap a tile for the stock</span></div><div class="tgrid">${tiles}</div></div>
   <div class="zone2"><div class="sech">Market <span class="sub">India and world, one line each</span></div>${ordered(tops()).slice(0,24).map(compact).join('')}</div>`}
function a3(){
  const cards=myStocks().map(({s,st,mv,sum})=>{const o=S.open[s.sym]?1:0;const show=(S.order==='latest'?[...st].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)):st);
   return `<div class="xrow" data-card="${s.sym}" data-open="${o}"><div class="xh" data-sel="stock:${s.sym}"><button class="xt" type="button" data-toggle="${s.sym}" aria-expanded="${!!o}" aria-label="Show or hide stories for ${esc(s.name)}"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg></button><div style="min-width:0;flex:1"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>${esc(s.name)}</b><span class="chip ${s.role}" style="cursor:inherit"><span class="dot"></span>${ROLE[s.role]}</span>${vchipH(s.sym)}</div><div class="muted" style="font-size:12px">${sum}</div></div><div style="text-align:right"><div class="num" style="font-weight:700">${inr(s.close)}</div><div class="num ${cl(mv)}" style="font-size:12px;font-weight:700">${pct(mv)}</div></div></div>
   <div class="xk">${show.length?show.map(x=>storyRow(x,{sym:s.sym,nochips:1,nobig:1})).join(''):'<div class="empty">No news about this stock today.</div>'}</div></div>`}).join('');
  return `<div class="sech">Your stocks <span class="ex">example</span><span class="sub">Open a row to see its stories</span></div>${cards}<div class="sech">Market news <span class="sub">India and world, strongest first</span></div>${ordered(tops()).slice(0,14).map(banner).join('')}`}
function stockList(){
  const rows=l=>l.map(s=>{const mv=(s.close-s.prev)/s.prev*100;
    return `<div class="row" data-sel="stock:${s.sym}"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>${esc(s.name)}</b><span class="spacer"></span><span class="num">${inr(s.close)}</span><span class="num ${cl(mv)}">${pct(mv)}</span></div>
    <div class="meta" style="align-items:center"><span>${s.sym}</span>${vchipH(s.sym)}${s.news.length?`<span>${s.news.length} stories today</span>`:''}</div></div>`}).join('');
  const all=Object.values(SYM);
  return `<div class="sech">Holdings <span class="ex">example</span><span class="chip holding" style="cursor:default">Holding</span></div>${rows(all.filter(s=>s.role==='holding'))}
   <div class="sech">Watchlist <span class="ex">example</span><span class="chip watch" style="cursor:default">Watching</span></div>${rows(all.filter(s=>s.role==='watch'))}
   <div class="sech">Ideas <span class="ex">example</span><span class="chip idea" style="cursor:default">Idea</span></div>${rows(all.filter(s=>s.role==='idea'))}`}
function renderList(){const m=VARS.find(v=>v[0]===S.v)[2]==='m';$('#tools').innerHTML=toolsHtml();
  $('#list').innerHTML=!m?stockList():S.tab==='archive'?archiveHtml():S.v==='a1'?a1():S.v==='a2'?a2():a3();
  const mo=$('#mood');mo.hidden=!m;if(m&&!mo.dataset.done){mo.innerHTML=moodHtml();mo.dataset.done=1}
  markSel()}
function markSel(){$$('#list .sel').forEach(e=>e.classList.remove('sel'));const k=S.sel;if(!k)return;
  $$(`#list [data-sel="${CSS.escape(k)}"]`).forEach(e=>{if(!e.classList.contains('chip'))e.classList.add('sel')});
  if(k.startsWith('stock:')){const c=$(`#list [data-card="${k.slice(6)}"]`);c&&c.classList.add('sel')}}
/* ---- pane pieces ---- */
const sampleTag=()=>'<span class="sample" title="Production data is still thin; these values are sample values">sample</span>';
function tokens(t){return new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(' ').filter(w=>w.length>3&&!['with','from','that','this','amid','after','stock','stocks','shares','share','today','price','india','indian'].includes(w)))}
function similar(s){const a=tokens(s.t);return Object.values(stories).filter(x=>x.id!==s.id&&!(x.at.slice(0,10)<D.now.slice(0,10))).map(x=>{const b=tokens(x.t);let i=0;a.forEach(w=>{if(b.has(w))i++});return[x,i/Math.max(1,Math.min(a.size,b.size))]}).filter(p=>p[1]>=.5).map(p=>p[0])}
function subjectOf(s){const t=s.t+' '+(s.sec||'');const M=D.mood;const sec=n=>M.sectors.find(x=>x.n===n);
  if(/\bIT\b|Nifty IT|tech stocks|IT stocks|IT shares/i.test(s.t)&&sec('IT'))return{kind:'sector',n:'Nifty IT',p:sec('IT').p,rel:['TCS']};
  const map={'Financial Services':'Financial Services','Automobile and Auto Components':'Auto','Metals & Mining':'Metal','Healthcare':'Pharma','Realty':'Realty','Oil Gas & Consumable Fuels':'Oil & Gas','Capital Goods':'Capital Goods'};
  if(s.sec&&map[s.sec]&&sec(map[s.sec])){const sn=map[s.sec];return{kind:'sector',n:'Nifty '+sn,p:sec(sn).p,sec:s.sec}}
  if(/Sensex|Nifty|stock market/i.test(s.t)){const i=M.idx.find(x=>x.n==='Nifty 50');return{kind:'index',n:'Nifty 50',p:i.p,rel:[]}}
  return null}
function summaryOf(s){const ks=Object.values(s.st||{});const tp=topicOf(s);const ctx={policy:'Interest rates and central bank decisions change what loans cost and what banks earn.',tech:'Technology shares often move together when big customers or AI news change.',bank:'Banks earn from the gap between lending and borrowing rates, so rate news matters.',energy:'Oil and gas prices decide how much energy firms earn.',metal:'Metal prices follow global demand, mainly from China and construction.',auto:'Car makers earn more when sales rise and input costs fall.',health:'Drug and hospital firms move on approvals, prices and demand.',realty:'Property shares move with home loan rates and sales.',results:'Quarterly results show whether a company is really earning more.',markets:'This is about the broad market, not one company.',world:'Global news reaches Indian shares through foreign investors, oil and the rupee.'}[tp.k];
  const g=ks.filter(x=>x.d==='good').length,b=ks.filter(x=>x.d==='bad').length;
  const own2=Object.keys(s.st).filter(own);
  let l1=ks.length?(own2.length?`This touches ${own2.length} of our example stocks. `:`It names ${ks.length} stock${ks.length>1?'s':''}, none in our example list. `)+(g&&!b?'It reads as good news for them.':b&&!g?'It reads as bad news for them.':'It cuts both ways for them.'):'It does not name a stock we follow.';
  return{l1,ctx}}
function bigChart(vals,labels,col){return spark(vals,{w:640,h:150,col})}
function sourcesBlock(s){const sim=similar(s);const kind=k=>k==='wire'?'News agency or paper':'News site or blog';
  const all=[s,...sim].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  return all.map(x=>`<div class="src"><b>${esc(x.src)}</b><span class="muted">${kind(x.k)}</span><span class="spacer"></span><span class="muted">${ago(x.at)}</span></div>`).join('')+(all.length===1?'<p class="plain">Only one source so far. We say "Big story" when several sources report the same thing.</p>':`<p class="plain">${all.length} sources reported this story. Earliest first.</p>`)}
function storyPane(id){const s=stories[id];const ks=Object.entries(s.st||{});const tp=topicOf(s);const sm=summaryOf(s);const sub=subjectOf(s);const old=s.at.slice(0,10)<D.now.slice(0,10);
  let h=`<button class="backbtn" type="button" data-back>Back to list</button><div ${tcol(s)}><div class="reg" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span>${s.rg==='world'?'World':'India'} . ${tp.l}</span>${s.w===2?'<span class="big">Big story</span>':''}${old?sampleTag():''}</div></div>
  <h2 style="margin:6px 0 4px">${esc(s.t)}</h2><div class="muted" style="font-size:12px">${esc(s.src)} . ${ago(s.at)}</div>
  <div class="sec"><h3>In plain words</h3><p class="lead">${esc(sm.l1)}</p><p class="plain" style="margin-top:6px">${esc(sm.ctx)}</p><div style="margin-top:12px"><a class="btn" href="${esc(s.l)}" target="_blank" rel="noopener noreferrer">Read the story at ${esc(s.src)}</a></div></div>`;
  h+=`<div class="sec"><h3>What it means for your stocks</h3>${ks.length?ks.map(([k,e])=>{const t=SYM[k];const mv=t?(t.close-t.prev)/t.prev*100:null;
   return `<div class="srow"><div class="who">${chip(k)}<span class="muted" style="font-size:12px">${esc(e.n.replace(' Limited',''))}</span><span class="dirp ${e.d}">${DIR[e.d]}</span></div><div class="rt2">${t?spark(stockSpark(k),{w:84,h:28}).replace('<svg','<svg class="spark"'):'<span class="muted" style="font-size:11px">no chart in this prototype</span>'}${t?`<span class="num ${cl(mv)}" style="font-weight:700;min-width:58px;text-align:right">${pct(mv)}</span>`:''}</div><div class="why">${esc(e.y)}</div></div>`}).join(''):'<p class="plain">This story names no stock we follow. It can still move the market; see the sector or index below.</p>'}<p class="plain">Charts show the last 60 trading days. The move is today's.</p></div>`;
  if(sub){const vs=walk(sub.n+'x',90,sub.p);
   h+=`<div class="sec"><h3>${esc(sub.n)} ${sampleTag()}</h3><div style="display:flex;gap:10px;align-items:baseline"><span class="num ${cl(sub.p)}" style="font-size:22px;font-weight:700">${pct(sub.p)}</span><span class="muted">today (real)</span></div>${bigChart(vs,'',sub.p>=0?'var(--gain)':'var(--loss)').replace('<svg','<svg style="width:100%;height:auto;aspect-ratio:640/150"')}<p class="plain">The ${esc(sub.n)} ${sub.p>=0?'rose':'fell'} ${Math.abs(sub.p).toFixed(2)}% today. The line shows the last 3 months; the history is sample until the index history is filled in.</p></div>`}
  const tracked=Object.values(SYM).filter(x=>x.sector&&(sub&&sub.sec?x.sector===sub.sec:sub&&sub.rel?sub.rel.includes(x.sym):x.sector===s.sec)&&x.sym!=='KMGMILK').map(x=>({n:x.name,s:x.sym,p:(x.close-x.prev)/x.prev*100,real:1}));
  const mv2=D.mood.gain.concat(D.mood.lose).filter(x=>x.sector&&(sub&&sub.sec?x.sector===sub.sec:x.sector===s.sec)).map(x=>({n:x.n,s:x.s,p:x.p}));
  const same=[...tracked,...mv2].sort((a,b)=>Math.abs(b.p)-Math.abs(a.p)).slice(0,5);
  if(sub&&sub.kind!=='index'||s.sec){const mx=Math.max(1,...same.map(x=>Math.abs(x.p)));
   h+=`<div class="sec"><h3>Same sector: biggest movers today</h3>${same.length?same.map(x=>`<div class="mv"><span title="${esc(x.n)}">${chip2(x)}</span><span class="bt"><i style="${x.p>=0?'left:50%':'right:50%'};width:${Math.abs(x.p)/mx*50}%;background:${x.p>=0?'var(--gain)':'var(--loss)'}"></i></span><span class="num ${cl(x.p)}" style="font-weight:700;text-align:right">${pct(x.p)}</span></div>`).join('')+'<p class="plain">Our example stocks and the biggest movers from the market list. Sorted by size of move.</p>':'<p class="plain">No big mover in this sector today.</p>'}</div>`}
  const rel=Object.values(stories).filter(x=>x.id!==s.id&&(x.sec&&x.sec===s.sec||Object.keys(x.st).some(k=>s.st[k])||(()=>{const a=tokens(s.t),b=tokens(x.t);let i=0;a.forEach(w=>{if(b.has(w))i++});return i>=2})())).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,4);
  h+=`<div class="sec"><h3>Every source</h3>${sourcesBlock(s)}</div>`;
  h+=`<div class="sec"><h3>Related earlier stories</h3>${rel.length?rel.map(x=>`<div class="row" data-sel="story:${x.id}" style="margin:0 -8px"><div class="t">${esc(x.t)}</div><div class="meta"><span>${esc(x.src)}</span><span>${ago(x.at)}</span>${x.at.slice(0,10)<D.now.slice(0,10)?sampleTag():''}</div></div>`).join(''):'<p class="plain">No related earlier story.</p>'}</div>`;
  return h}
function chip2(x){return SYM[x.s]?`<span class="chip ${SYM[x.s].role}" data-sel="stock:${x.s}" style="cursor:pointer"><span class="dot"></span>${esc(x.s)}</span>`:`<span style="font-weight:600">${esc(x.s)}</span>`}
function filingPane(id){const e=filingsAll[id];const kind={results:'Results',board_meeting:'Board meeting',management:'A change in senior management',orders:'A new order',buy_back:'A share buy-back'};
  const plain={results:'The company reported its profit and sales for a quarter.',board_meeting:'The directors met and sent the exchange a note of what they decided.',management:'A director or senior manager joined, left or was confirmed.',orders:'The company won or placed an order.',buy_back:'The company plans to buy its own shares back from owners.'};
  return `<button class="backbtn" type="button" data-back>Back to list</button><div class="muted" style="font-size:12px">Company filing . ${ago(e.at)}</div><h2 style="margin:6px 0 10px">${esc(e.h)}</h2><div class="sec"><h3>${kind[e.k]||e.k}</h3><p>${esc(plain[e.k]||e.s)}</p></div><div class="sec"><h3>Read it</h3><a class="btn" href="${esc(e.u)}" target="_blank" rel="noopener noreferrer">Open the notice at NSE</a></div>`}
/* ---- key numbers ---- */
function derived(sym){const s=SYM[sym];const n=s.c.length;const dts=s.d;const last=Date.parse(dts[n-1]);
  const yr=[];for(let i=0;i<n;i++)if(Date.parse(dts[i])>=last-365*864e5)yr.push(i);
  const hi=Math.max(...yr.map(i=>s.h?s.h[i]:s.c[i])),lo=Math.min(...yr.map(i=>s.l?s.l[i]:s.c[i]));
  const rec=[];for(let i=n-21;i<n-1;i++)if(i>=0&&s.v[i])rec.push(s.v[i]);const avg=rec.length?rec.reduce((a,b)=>a+b,0)/rec.length:null;
  return{hi,lo,vol:s.v[n-1],avg,ratio:avg?s.v[n-1]/avg:null,days:rec.length}}
function knGroups(sym,nov){const s=SYM[sym];const sm=SAMPLE[sym];const k=!nov&&sm?sm.kn:null;const dv=derived(sym);const R=!nov&&sm?sm.res[0]:null;
  const smp=(v)=>nov?null:v;const bar=(v,min,max,z)=>({v,min,max,z});
  const t=(label,st,val,o)=>Object.assign({label,st,val},o||{});
  const G=[
  ['Valuation','What you pay for the company',[
    t('Market value','sample',k&&cr(k.mcap),{mean:'The price of the whole company on the stock market: share price times number of shares.',note:k&&(k.mcap>500000?'Very large company':k.mcap>100000?'Large company':'Mid-size company')}),
    t('P/E: price for each Rs 1 of yearly profit','sample',k&&'Rs '+k.pe,{cmp:k&&bar(k.pe,0,Math.max(40,k.peh*1.5),[k.pel,k.peh]),note:k&&`Similar companies: ${k.pel} to ${k.peh}`,mean:'How many rupees you pay for each rupee of yearly profit. Lower is cheaper, but a lower price can also mean slower growth.'}),
    t('Industry P/E','sample',k&&'Rs '+k.ind,{note:'Middle figure of similar companies',mean:'The usual P/E of similar companies. Compare it with this stock\'s own P/E.'}),
    t('P/B: price vs what the books say','coll',null,{why:'We pull it weekly from Yahoo but do not show it yet.',mean:'Share price divided by net worth per share. Below 1 can mean cheap, mostly useful for banks.'}),
    t('Book value per share','coll',null,{why:'Can be worked out from price and P/B.',mean:'What each share would get if the company sold everything and paid every debt.'}),
    t('Earnings per share (last 4 quarters)','sample',k&&inr(k.eps,1),{mean:'The profit the company made for each share over the last four quarters.',note:'Adds up filed results'}),
    t('Dividend yield','coll',null,{why:'We pull the yearly dividend per share but not the yield.',mean:'Yearly dividend as a share of the price. It is the cash you get just for holding.'})]],
  ['Profitability','How well it turns sales into profit',[
    t('Profit margin','coll',null,{why:'Pulled weekly from Yahoo, not shown yet.',mean:'Of every Rs 100 of sales, how much stays as profit.'}),
    t('Operating margin','coll',null,{why:'Pulled weekly from Yahoo, not shown yet.',mean:'Profit from the main business before interest and tax, per Rs 100 of sales.'}),
    t('ROE: profit on owners\' money','miss',null,{why:'Needs the balance sheet. We do not read it.',mean:'Yearly profit as a share of the money owners have put in. Above 15% is usually good.'}),
    t('ROCE: profit on all money used','miss',null,{why:'Needs the balance sheet. We do not read it.',mean:'Profit before interest and tax as a share of all capital, including loans.'})]],
  ['Growth','Is the business getting bigger',[
    t('Sales growth, latest quarter','sample',R&&(R[3]>=0?'+':'')+R[3]+'%',{cmp:R&&bar(R[3],-30,30,[0,10]),note:'Versus the same quarter last year',mean:'How much more (or less) the company sold than in the same quarter a year ago.'}),
    t('Profit growth, latest quarter','sample',R&&(R[4]>=0?'+':'')+R[4]+'%',{cmp:R&&bar(R[4],-30,30,[0,15]),note:'Versus the same quarter last year',mean:'How much more (or less) profit than in the same quarter a year ago.'}),
    t('Sales growth, 3 and 5 years','miss',null,{why:'We keep at most 8 quarters of results.',mean:'Yearly growth in sales over 3 and 5 years. Shows if growth lasts.'}),
    t('Profit growth, 3 and 5 years','miss',null,{why:'We keep at most 8 quarters of results.',mean:'Yearly growth in profit over 3 and 5 years.'})]],
  ['Balance sheet','How much it owes',[
    t('Debt to equity','coll',null,{why:'Pulled weekly from Yahoo, not shown yet.',mean:'Money owed for every Rs 1 owners put in. Under 1 is comfortable for most firms; banks run higher.'}),
    t('Face value','miss',null,{why:'Not in our source files.',mean:'The nominal value printed on each share. It does not tell you the price.'})]],
  ['Trading','How the share trades',[
    t('52-week range','real',inr(dv.lo,0)+' to '+inr(dv.hi,0),{cmp:bar(s.close,dv.lo,dv.hi),note:Math.round((s.close-dv.lo)/(dv.hi-dv.lo)*100)+'% of the way up',mean:'The lowest and highest price in the last year. The mark shows where today\'s price sits.',small:1}),
    t('Volume vs 20-day average','real',dv.ratio?dv.ratio.toFixed(1)+'x':'Not enough days',{cmp:dv.ratio?bar(Math.min(dv.ratio,3),0,3,[0.8,1.2]):null,note:dv.avg?`${(dv.vol/1e5).toFixed(1)} lakh shares today`:'',mean:'Shares traded today compared with the average of the last 20 days. Above 1.5x means unusual interest.'}),
    t('Delivery: shares kept, not flipped','real',s.deliv!=null?Math.round(s.deliv)+'%':'Not given',{cmp:s.deliv!=null?bar(s.deliv,0,100,[35,60]):null,note:'Higher means buyers are holding',mean:'Of all shares traded today, the share that buyers took and kept instead of selling the same day.'}),
    t('Beta: swings vs the market','coll',null,{why:'Pulled weekly from Yahoo, not shown yet.',mean:'1 means it moves like the market. Above 1 swings more, below 1 swings less.'})]],
  ['Ownership','Who holds the shares',[
    t('Promoter holding','sample',k&&(k.promo?k.promo[0]+'%':'None'),{cmp:k&&k.promo?bar(k.promo[0],0,100,[40,75]):null,note:k&&(k.promo?(k.promo[1]?`${k.promo[1]>0?'Up':'Down'} ${Math.abs(k.promo[1])} points this quarter`:'Unchanged this quarter'):'Held by funds and the public'),mean:'The share of the company held by the founding group. High and steady means the owners back it.'}),
    t('Insiders and promoters together','sample',k&&k.insid+'%',{cmp:k?bar(k.insid,0,100,[40,75]):null,mean:'Shares held by people who run the company, as reported by Yahoo.'}),
    t('Pledged by promoters','miss',null,{why:'The exchange gives no history; we left it out on purpose.',mean:'Shares promoters have put up to borrow money. A high share is a warning sign.'}),
    t('Foreign and Indian funds holding','miss',null,{why:'Our shareholding Job reads promoters only.',mean:'How much of the company is held by foreign and Indian funds, and whether they are adding.'})]]];
  return G}
function tileHtml(t,gi,ti){
  if(t.st==='coll'||t.st==='miss'){return `<button class="kt gap ${t.st}" type="button" data-mean="${esc(t.mean)} ${esc(t.why)}" data-k="${gi}-${ti}"><div class="k"><span>${esc(t.label)}</span></div><div class="v">Not in our data yet</div><span class="gtag ${t.st}">${t.st==='coll'?'Pulled, not shown':'Not collected'}</span></button>`}
  if(t.val==null){return `<button class="kt gap miss" type="button" data-mean="${esc(t.mean)}"><div class="k"><span>${esc(t.label)}</span></div><div class="v">No value yet</div></button>`}
  const c=t.cmp;let bar='';if(c){const p=v=>Math.max(0,Math.min(100,(v-c.min)/(c.max-c.min)*100));bar=`<div class="cb">${c.z?`<div class="z" style="left:${p(c.z[0])}%;width:${p(c.z[1])-p(c.z[0])}%"></div>`:''}<div class="m" style="left:${p(c.v)}%"></div></div>`}
  return `<button class="kt" type="button" data-mean="${esc(t.mean)}" title="${esc(t.mean)}" data-k="${gi}-${ti}"><div class="k"><span>${esc(t.label)}</span>${t.st==='sample'?'<span class="sample">sample</span>':''}</div><div class="v num" ${t.small?'style="font-size:15px"':''}>${esc(t.val)}</div>${bar}<div class="cl">${esc(t.note||'')}</div></button>`}
function keyNumbers(sym,nov){const G=knGroups(sym,nov);
  return `<div class="legend"><span><i style="background:var(--c3)"></i>Value</span><span><i style="background:color-mix(in srgb,var(--pri) 35%,transparent)"></i>Usual range</span><span><i style="background:transparent;box-shadow:inset 0 0 0 1.5px var(--line)"></i>Not in our data yet</span></div>`+
  G.map((g,gi)=>`<div class="kg"><h4>${g[0]}</h4><span class="muted" style="font-size:12px">${g[1]}</span></div><div class="ktiles">${g[2].map((t,ti)=>tileHtml(t,gi,ti)).join('')}</div>`).join('')+`<div class="meaning" id="meaning" aria-live="polite">Tap or hover a tile to see what the number means in plain words.</div>`}
/* ---- stock pane ---- */
function stockPane(sym,mode){const s=SYM[sym];const sm=SAMPLE[sym];const nov=mode==='nov'||!sm;const mv=s.close-s.prev,mvp=mv/s.prev*100;
  const v=nov?'No view yet':sm.verdict;const news=sortStrong(s.news.map(i=>stories[i]).filter(Boolean));const days=s.d.length;
  const reason=!nov?'':sym==='KMGMILK'?`We hold only ${days} price days for this stock, the first on ${dstr(s.d[0])}. We need about a year of prices before we give a view.`:`Our market-index history is missing, so we cannot yet judge how this stock moves against the market. We hold ${days} price points for it. The view appears once the index history is filled in.`;
  const fil=D.filings[sym]||[];
  let h=`<button class="backbtn" type="button" data-back>Back to list</button>
  <div class="phead"><div><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="chip ${s.role}" style="cursor:default"><span class="dot"></span>${ROLE[s.role]} <span class="ex" style="background:transparent;color:inherit;padding:0">example</span></span><span class="muted" style="font-size:12px">${s.sym} on ${s.ex}${s.sector?' . '+esc(s.sector):''}</span></div><h2 style="margin-top:6px">${esc(s.name)}</h2></div>
   <div style="text-align:right"><span class="vchip ${vcls(v)}">${v}</span> ${nov?'':sampleTag()}</div></div>
  <div style="margin-top:8px;display:flex;align-items:baseline;gap:12px;flex-wrap:wrap"><span class="price num">${inr(s.close)}</span><span class="num ${cl(mv)}" style="font-weight:600;font-size:16px">${mv>=0?'+':''}${mv.toFixed(2)} (${pct(mvp)})</span></div>
  <p class="plain">${mv>=0?'Up':'Down'} ${inr(Math.abs(mv))} from yesterday's close of ${inr(s.prev)}.</p>`;
  h+=`<div class="sec"><h3>Price chart</h3><div class="seg" id="ranges" role="group" aria-label="Chart range" style="display:inline-flex">${['1M','6M','1Y','5Y'].map(r=>`<button type="button" data-range="${r}" aria-pressed="${S.range===r}">${r}</button>`).join('')}</div><div class="chartwrap" id="chartwrap" style="margin-top:8px"></div><p class="plain" id="chartsay"></p><div class="fcl" id="fcl"></div></div>`;
  h+=`<div class="sec"><h3>Key numbers ${nov?'':''}</h3><p class="plain">Each tile has the value, a small comparison bar and, on tap, a plain meaning. Dashed tiles are numbers we do not have on screen yet.</p><div class="kn" id="kn">${keyNumbers(sym,nov)}</div></div>`;
  h+=`<div class="sec"><h3>Our view ${nov?'':sampleTag()}</h3>`;
  if(nov)h+=`<div class="reason"><b>No view yet</b>${esc(reason)}</div><p class="plain">Until then we show only what we have: the price chart, key numbers and the news.</p>`;
  else{const pv=sm.chance;h+=`<p style="font-size:15px;font-weight:500">${esc(sm.s1)}</p>
   <div class="tiles"><div class="tile"><div class="k">Chance it is higher in 3 months</div><div class="v num">${pv}%</div><p class="plain">${pv>=55?'Better than even.':pv>=45?'About even.':'Less than even.'} Out of 100 similar past situations, ${pv} ended higher.</p></div>
   <div class="tile"><div class="k">Likely range in 3 months</div><div class="v num" style="font-size:20px">${inr(sm.lo)} to ${inr(sm.hi)}</div><p class="plain">The cone on the chart. We expect the price inside it about 8 times in 10.</p></div></div>
   <div class="two"><div><b>Reasons for</b><ul class="pl">${sm.pro.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div><div><b>Reasons against</b><ul class="pl against">${sm.con.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div></div>
   <div style="margin-top:12px"><b>What would change our view</b><ul class="pl change">${sm.chg.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`}
  h+='</div>';
  h+=`<div class="sec"><h3>Results, last 4 quarters ${nov?'':sampleTag()}</h3>`;
  if(nov)h+='<p class="plain">No results filed yet.</p>';
  else h+=`<div style="overflow-x:auto"><table class="rt"><tr><th>Quarter</th><th class="n">Sales (Rs cr)</th><th class="n">Profit (Rs cr)</th><th>In plain words</th></tr>${sm.res.map(r=>`<tr><td>${r[0]}</td><td class="n num">${r[1].toLocaleString('en-IN')}</td><td class="n num">${r[2].toLocaleString('en-IN')}</td><td>Sales ${r[3]>=0?'grew':'fell'} ${Math.abs(r[3])}% on a year ago. Profit ${r[4]>=0?'grew':'fell'} ${Math.abs(r[4])}%.</td></tr>`).join('')}</table></div>`;
  h+='</div>';
  h+=`<div class="sec"><h3>News about this stock</h3>${news.length?news.slice(0,6).map(x=>{const e=x.st[sym]||{d:'mixed',y:''};return `<div class="row" data-sel="story:${x.id}" style="margin:0 -8px"><div class="t">${esc(x.t)}</div><div class="meta"><span>${esc(x.src)}</span><span>${ago(x.at)}</span><span class="dirp ${e.d}">${DIR[e.d]}</span></div><div class="why">${esc(e.y)}</div></div>`}).join('')+(news.length>6?`<p class="plain">+${news.length-6} more stories today.</p>`:''):'<p class="plain">No news about this stock today.</p>'}</div>`;
  h+=`<div class="sec"><h3>Promoters ${nov?'':sampleTag()}</h3>`;
  if(nov)h+='<p class="plain">No ownership data yet.</p>';
  else{const k=sm.kn;h+=k.promo?`<p>The founding group owns <b class="num">${k.promo[0]}%</b>${k.promo[1]?`, ${k.promo[1]>0?'up':'down'} ${Math.abs(k.promo[1])} points since last quarter`:', unchanged since last quarter'}. A high and steady share means the owners still back it.</p>`:'<p>No single owner group. Funds and the public hold the shares. That is normal for a big bank.</p>'}
  h+='</div>';
  h+=`<div class="sec"><h3>Company filings ${fil.length||nov?'':sampleTag()}</h3>`;
  if(fil.length)h+=fil.map(f=>`<div class="row" style="margin:0 -8px;cursor:default"><div class="t">${esc(f.h)}</div><div class="meta"><span>${esc(f.k)}</span><span>${dstr(f.at.slice(0,10))}</span></div></div>`).join('');
  else if(nov)h+='<p class="plain">No filings seen yet.</p>';
  else h+=sm.filings.map(f=>`<div class="row" style="margin:0 -8px;cursor:default"><div class="t">${esc(f[0])}</div><div class="meta"><span>${f[1]}</span><span>${dstr(f[2])}</span></div></div>`).join('');
  return h+'</div>'}
function renderPane(){const k=S.sel||'';const i=k.indexOf(':');const t=k.slice(0,i),id=k.slice(i+1);const mode=S.v==='sb'?'nov':'a';
  $('#pane').innerHTML=t==='stock'?stockPane(id,mode):t==='story'?storyPane(id):t==='filing'?filingPane(id):'';
  if(t==='stock')drawChart(id,mode)}
/* ---- chart with forecast cone ---- */
const RANGE_DAYS={'1M':31,'6M':183,'1Y':365,'5Y':1825};
function drawChart(sym,mode){const s=SYM[sym];const last=Date.parse(s.d[s.d.length-1]);const cut=last-RANGE_DAYS[S.range]*864e5;
  let pts=[];s.d.forEach((d,i)=>{const t=Date.parse(d);if(t>=cut)pts.push([t,s.c[i]])});
  const wrap=$('#chartwrap'),say=$('#chartsay');if(!wrap)return;
  if(pts.length<2){wrap.innerHTML='<p class="plain" style="padding:30px 0">Not enough price days for this range.</p>';say.textContent='';return}
  const fc=mode==='nov'?null:callOf(sym);
  const W=640,H=250,L=52,R=12,T=14,B=26;const plotW=W-L-R;const bandW=fc?plotW*.24:0;const hist=plotW-bandW;
  const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);const x0=Math.min(...xs),x1=Math.max(...xs);
  let a=Math.min(...ys),b=Math.max(...ys);if(fc){a=Math.min(a,fc.lo,fc.sell,fc.down);b=Math.max(b,fc.hi,fc.rise,fc.up)}
  const pad=(b-a)*.08||1;const y0=a-pad,y1=b+pad;
  const X=t=>L+(t-x0)/(x1-x0||1)*hist,Y=v=>T+(1-(v-y0)/(y1-y0))*(H-T-B);
  const FX=days=>L+hist+days/91*bandW;
  const line=pts.map((p,i)=>(i?'L':'M')+X(p[0]).toFixed(1)+' '+Y(p[1]).toFixed(1)).join('');
  const area=line+`L${X(x1).toFixed(1)} ${H-B}L${X(x0).toFixed(1)} ${H-B}Z`;
  const up=ys[ys.length-1]>=ys[0];const col=up?'var(--gain)':'var(--loss)';
  let grid='';for(let i=0;i<4;i++){const v=y0+(y1-y0)*i/3,y=Y(v);grid+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="var(--line2)"/><text x="${L-6}" y="${y+4}" text-anchor="end">${Math.round(v).toLocaleString('en-IN')}</text>`}
  const f=p=>new Date(p).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:S.range==='5Y'||S.range==='1Y'?'2-digit':undefined,timeZone:'Asia/Kolkata'});
  const lp=pts[pts.length-1];const lx=X(lp[0]),ly=Y(lp[1]);
  let cone='',lv='',legend='';
  if(fc){const k=Math.sqrt(30/91);const lo1=lp[1]+(fc.lo-lp[1])*k,hi1=lp[1]+(fc.hi-lp[1])*k,mid1=lp[1]+(fc.mid-lp[1])*k;
   const K50=.55;const nodes=[[0,lp[1],lp[1],lp[1]],[30,lo1,mid1,hi1],[91,fc.lo,fc.mid,fc.hi]];
   const poly=(fn)=>nodes.map(n=>FX(n[0]).toFixed(1)+','+Y(fn(n)).toFixed(1));
   const o80=poly(n=>n[1]).concat(poly(n=>n[3]).reverse()).join(' ');
   const o50=poly(n=>n[2]-(n[2]-n[1])*K50).concat(poly(n=>n[2]+(n[3]-n[2])*K50).reverse()).join(' ');
   cone=`<polygon points="${o80}" fill="var(--pri)" opacity=".14"/><polygon points="${o50}" fill="var(--pri)" opacity=".26"/><path d="M${nodes.map(n=>FX(n[0]).toFixed(1)+' '+Y(n[2]).toFixed(1)).join('L')}" fill="none" stroke="var(--pri)" stroke-width="2" stroke-dasharray="5 3"/>
   <line x1="${lx}" x2="${lx}" y1="${T}" y2="${H-B}" stroke="var(--tx2)" stroke-dasharray="2 3" opacity=".6"/><text x="${lx+4}" y="${T+8}">today</text>`;
   const lines=[['Could rise to',fc.rise,'var(--gain)'],['Sell at once at',fc.sell,'var(--loss)'],['View moves up at',fc.up,'var(--tx2)'],['View moves down at',fc.down,'var(--warn)']].sort((a,b)=>b[1]-a[1]);
   let prevY=-99;lv=lines.map(l=>{let y=Y(l[1]);let ty=y-3;if(ty-prevY<12)ty=prevY+12;prevY=ty;return `<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="${l[2]}" stroke-dasharray="4 4" opacity=".8"/><text x="${L+4}" y="${ty}" style="fill:${l[2]};font-weight:600">${l[0]} ${Math.round(l[1]).toLocaleString('en-IN')}</text>`}).join('');
   legend=`<span><i style="border-color:var(--pri)"></i>Likely path</span><span>Dark band: likely range, light band: wider range, 3 months ahead</span>${sampleTag()}`}
  else legend='<span>No forecast drawn: we have no view for this stock yet.</span>';
  wrap.innerHTML=`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price chart for ${esc(s.name)}, ${S.range}${fc?', with our forecast':''}" style="aspect-ratio:${W}/${H}"><defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".25"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>${grid}${cone}${lv}
   <path d="${area}" fill="url(#ag)"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>
   <circle cx="${lx}" cy="${ly}" r="4.5" fill="${col}"/><text x="${L}" y="${H-6}">${f(x0)}</text><text x="${L+hist}" y="${H-6}" text-anchor="end">${f(x1)}</text>${fc?`<text x="${W-R}" y="${H-6}" text-anchor="end">in 3 months</text>`:''}
   <line id="hl" y1="${T}" y2="${H-B}" stroke="var(--tx2)" stroke-dasharray="3 3" visibility="hidden"/><circle id="hd" r="4" fill="var(--surf)" stroke="${col}" stroke-width="2" visibility="hidden"/></svg><div class="readout num" id="ro" hidden></div>`;
  $('#fcl').innerHTML=legend;
  const svg=wrap.querySelector('svg'),ro=$('#ro'),hl=$('#hl'),hd=$('#hd');
  const mm=e=>{const r=svg.getBoundingClientRect();const cx=((e.touches?e.touches[0].clientX:e.clientX)-r.left)/r.width*W;if(cx>L+hist)return;const t=x0+(cx-L)/hist*(x1-x0);
    let bi=0,bd=1e18;pts.forEach((p,i)=>{const d=Math.abs(p[0]-t);if(d<bd){bd=d;bi=i}});const p=pts[bi];
    hl.setAttribute('x1',X(p[0]));hl.setAttribute('x2',X(p[0]));hl.setAttribute('visibility','visible');hd.setAttribute('cx',X(p[0]));hd.setAttribute('cy',Y(p[1]));hd.setAttribute('visibility','visible');
    ro.hidden=false;ro.textContent=f(p[0])+'  '+inr(p[1])};
  svg.addEventListener('mousemove',mm);svg.addEventListener('touchmove',mm);svg.addEventListener('mouseleave',()=>{hl.setAttribute('visibility','hidden');hd.setAttribute('visibility','hidden');ro.hidden=true});
  const ch=(ys[ys.length-1]-ys[0])/ys[0]*100;const lbl={'1M':'month','6M':'6 months','1Y':'year','5Y':'5 years'}[S.range];
  say.innerHTML=`In the last ${lbl} the price went from ${inr(ys[0])} to ${inr(ys[ys.length-1])}, a change of <b class="${cl(ch)}">${pct(ch)}</b>. It ranged between ${inr(Math.min(...ys))} and ${inr(Math.max(...ys))}.${fc?` Our forecast: likely ${inr(fc.mid)} in 3 months, inside ${inr(fc.lo)} to ${inr(fc.hi)}.`:''}`}
/* ---- wiring ---- */
const narrow=()=>matchMedia('(max-width:760px)').matches;
function select(k,open){S.sel=k;markSel();renderPane();if(open&&narrow()){document.body.classList.add('sheet');$('#panecol').scrollTop=0}else $('#panecol').scrollTop=0}
function defaultSel(){const f=$('#list [data-sel]:not(.chip)');S.sel=f?f.dataset.sel:null}
function setVariant(v){S.v=v;S.q='';S.tab='today';S.sel=v==='sb'?'stock:KMGMILK':null;document.body.classList.remove('sheet');
  $('#variants').innerHTML=`<span class="grp">Market and news</span>`+VARS.filter(x=>x[2]==='m').map(x=>`<button role="tab" type="button" data-v="${x[0]}" aria-selected="${x[0]===v}">${x[1]}</button>`).join('')+`<span class="grp">Stock pane</span>`+VARS.filter(x=>x[2]==='s').map(x=>`<button role="tab" type="button" data-v="${x[0]}" aria-selected="${x[0]===v}">${x[1]}</button>`).join('');
  renderList();if(!S.sel)defaultSel();if(v==='sa'&&!S.sel)S.sel='stock:HDFCBANK';markSel();renderPane()}
document.addEventListener('click',e=>{const t=e.target;
  const v=t.closest('[data-v]');if(v){setVariant(v.dataset.v);window.scrollTo(0,0);return}
  if(t.closest('[data-back]')){document.body.classList.remove('sheet');return}
  const rg=t.closest('[data-range]');if(rg){S.range=rg.dataset.range;$$('#ranges button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.range===S.range));drawChart(S.sel.slice(6),S.v==='sb'?'nov':'a');return}
  const mt=t.closest('[data-mean]');if(mt){$$('.kt.on').forEach(x=>x.classList.remove('on'));mt.classList.add('on');const m=$('#meaning');if(m)m.textContent=mt.dataset.mean;return}
  const tg=t.closest('[data-toggle]');if(tg){const k=tg.dataset.toggle;S.open[k]=S.open[k]?0:1;const row=tg.closest('.xrow');row.dataset.open=S.open[k];tg.setAttribute('aria-expanded',!!S.open[k]);e.stopPropagation();return}
  const tb=t.closest('[data-tab]');if(tb){S.tab=tb.dataset.tab;renderList();defaultSel();markSel();renderPane();return}
  const od=t.closest('[data-order]');if(od){S.order=od.dataset.order;renderList();defaultSel();markSel();renderPane();return}
  const sel=t.closest('[data-sel]');if(sel)select(sel.dataset.sel,true)});
document.addEventListener('mouseover',e=>{const mt=e.target.closest&&e.target.closest('.kt[data-mean]');if(mt){const m=$('#meaning');if(m)m.textContent=mt.dataset.mean}});
document.addEventListener('input',e=>{if(e.target.id==='q'){S.q=e.target.value;const pos=e.target.selectionStart;renderList();const q=$('#q');q.focus();q.setSelectionRange(pos,pos)}});
document.addEventListener('keydown',e=>{if(e.target.matches('input'))return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){const it=$$('#list [data-sel]:not(.chip)').filter(x=>x.offsetParent!==null);if(!it.length)return;e.preventDefault();
    let i=it.findIndex(x=>x.dataset.sel===S.sel);i=e.key==='ArrowDown'?Math.min(it.length-1,i+1):Math.max(0,i<0?0:i-1);
    select(it[i].dataset.sel,false);it[i].scrollIntoView({block:'nearest'})}
  if(e.key==='Enter'&&narrow()&&S.sel)document.body.classList.add('sheet');
  if(e.key==='Escape')document.body.classList.remove('sheet')});
$('#theme').addEventListener('click',()=>{const r=document.documentElement;const dark=r.dataset.theme?r.dataset.theme==='dark':matchMedia('(prefers-color-scheme:dark)').matches;r.dataset.theme=dark?'light':'dark';if(S.sel&&S.sel.startsWith('stock:'))drawChart(S.sel.slice(6),S.v==='sb'?'nov':'a')});
setVariant('a1');
