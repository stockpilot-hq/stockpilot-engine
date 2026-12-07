/* Round 4 prototype logic. Data: public market data from the model release (embedded) plus hand-written values tagged "sample". */
const NOW=Date.parse(D.now);
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(n,d)=>Number(n).toLocaleString('en-IN',{minimumFractionDigits:d||0,maximumFractionDigits:d==null?2:d});
const inr=(n,d)=>'Rs '+fmt(n,d);
const cr=n=>'Rs '+Math.round(n).toLocaleString('en-IN')+' cr';
const pct=p=>(p>0?'+':p<0?'−':'')+Math.abs(p).toFixed(2)+'%';
const cl=v=>v>0?'up':v<0?'dn':'';
const SYM=D.stocks,M=D.mood;
const ROLE={holding:'Holding',watch:'Watching',idea:'Idea'};
const DIR={good:'Good for it',bad:'Bad for it',mixed:'Mixed'};
const MVARS=[['s1','S1','Collapsible card'],['s2','S2','Pinned in list'],['s3','S3','Ticker in top bar'],['s4','S4','News | Market switch']];
const KVARS=[['k3','K3+','Dense table'],['k1','K1','All groups, no tabs'],['k2','K2','Chart beside numbers']];
const S={m:'s1',k:'k3',nav:'market',sel:null,open:false,tab:'today',order:'ranked',range:'1Y',q:'',mkOpen:false,s4:'news'};
const stories={};D.recent.forEach(s=>stories[s.id]=s);D.archive.forEach(s=>stories[s.id]=s);
function ago(at){const m=Math.max(0,Math.floor((NOW-Date.parse(at))/60000));return m<1?'just now':m<60?m+' min ago':m<1440?Math.floor(m/60)+' h ago':Math.floor(m/1440)+' d ago'}
function dstr(d){return new Date(d.length>10?d:d+'T12:00:00+05:30').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'})}
function rng(str){let h=1779033703^str.length;for(let i=0;i<str.length;i++){h=Math.imul(h^str.charCodeAt(i),3432918353);h=h<<13|h>>>19}let a=h>>>0;return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
/* a sample walk that ends on today's real close and move */
function walk(name,n,lastPct,end){const r=rng(name);let v=100,a=[100];for(let i=1;i<n;i++){v*=1+(r()-.5)*.018+.0003;a.push(v)}a.push(a[n-1]*(1+lastPct/100));const k=(end||100)/a[n];return a.map(x=>x*k)}
function spark(vals,o){o=o||{};const W=o.w||64,H=o.h||20,p=2;const mn=Math.min(...vals),mx=Math.max(...vals);const X=i=>p+i/(vals.length-1)*(W-2*p),Y=v=>p+(1-(v-mn)/(mx-mn||1))*(H-2*p);
  const col=o.col||(vals[vals.length-1]>=vals[0]?'var(--gain)':'var(--loss)');const d=vals.map((v,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1)).join('');
  const area=o.area?`<path d="${d}L${X(vals.length-1).toFixed(1)} ${H}L${X(0)} ${H}Z" fill="${col}" opacity=".12"/>`:'';
  return `<svg class="spark" width="${o.fluid?'100%':W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${area}<path d="${d}" fill="none" stroke="${col}" stroke-width="${o.sw||1.5}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`}
const ICON={globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',rate:'<path d="M4 18V9M10 18V5M16 18v-7M22 18H2"/>',bank:'<path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"/>',chip:'<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',oil:'<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>',metal:'<path d="M3 17l3-9h12l3 9zM8 8l-2 9M16 8l2 9"/>',car:'<path d="M4 15l2-6h12l2 6v3H4zM4 15h16"/><circle cx="8" cy="18" r="1.5"/><circle cx="16" cy="18" r="1.5"/>',pill:'<rect x="4" y="9" width="16" height="6" rx="3" transform="rotate(-35 12 12)"/><path d="M10 7.5l4 4"/>',home:'<path d="M4 11l8-7 8 7M6 10v10h12V10"/>',trend:'<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>',doc:'<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/>',
 chev:'<path d="M6 9l6 6 6-6"/>',right:'<path d="M9 6l6 6-6 6"/>',pin:'<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>',today:'<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',news:'<path d="M5 5h11v14H6a2 2 0 0 1-2-2V6M16 9h4v8a2 2 0 0 1-2 2M8 9h5M8 13h5"/>',case:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2"/>',eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',bulb:'<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',cog:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',back:'<path d="M15 6l-6 6 6 6"/>'};
const ico=(k,c)=>`<svg class="ico ${c||''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
function topicOf(s){const t=s.t+' '+(s.sec||'');
  if(/RBI|repo|inflation|\bFed\b|ECB|budget|GST|tariff|central bank|policy|rate cut|rate hike|interest rate/i.test(t))return{k:'policy',l:'Rates and policy',i:'rate'};
  if(/\bIT\b|tech|TCS|Infosys|software|\bAI\b|chip|semiconductor/i.test(t))return{k:'tech',l:'Technology',i:'chip'};
  if(/bank|loan|lending|HDFC|ICICI|SBI|Financial/i.test(t))return{k:'bank',l:'Banks and finance',i:'bank'};
  if(/\boil\b|crude|Reliance|gas|energy|Oil Gas|petrol/i.test(t))return{k:'energy',l:'Oil and energy',i:'oil'};
  if(/steel|metal|mining|copper|aluminium|Metals/i.test(t))return{k:'metal',l:'Metals',i:'metal'};
  if(/\bauto\b|car\b|cars\b|vehicle|EV\b|Automobile|Maruti|Tata Motors/i.test(t))return{k:'auto',l:'Autos',i:'car'};
  if(/pharma|drug|health|hospital|Healthcare/i.test(t))return{k:'health',l:'Health',i:'pill'};
  if(/realty|real estate|housing|property/i.test(t))return{k:'realty',l:'Property',i:'home'};
  if(/result|earnings|quarter|profit|revenue|Q[1-4]/i.test(t))return{k:'results',l:'Results',i:'doc'};
  if(/Sensex|Nifty|stock market|shares|market/i.test(t))return{k:'markets',l:'Markets',i:'trend'};
  return s.rg==='world'?{k:'world',l:'World',i:'globe'}:{k:'markets',l:'Markets',i:'trend'}}
const smp=t=>`<span class="smp" title="Production data is still thin; this is a sample value">${t||'sample'}</span>`;

/* ---- sample call and fundamentals (not real: production has no views yet) ---- */
const SAMPLE={
HDFCBANK:{verdict:'Hold',chance:58,lo:820,hi:930,s1:'Hold. The bank is sound, but there is no strong reason to add or sell today.',
 pro:['Bank lending rates are rising, which can lift what the bank earns on each loan.','The price sits close to its 200-day average, a level where it has held before.'],
 con:['Analysts talk about margin pressure and questions over leadership.','Loan demand can slow when borrowing becomes dearer.'],
 chg:['A close below Rs 820 would move us to Trim.','Strong loan growth in the next results would move us to Add.'],
 res:[['Sep 2026',96000,19100,6,8],['Jun 2026',94200,18500,5,7],['Mar 2026',92100,18300,5,6],['Dec 2025',90400,17800,4,3]],
 kn:{mcap:1336000,pe:19,pel:15,peh:24,ind:18,eps:45.7,promo:null,insid:0.1},filings:[['Board meeting on results','Results','2026-11-04'],['Change in senior management','Management','2026-10-12']]},
ICICIBANK:{verdict:'Add',chance:64,lo:1560,hi:1790,s1:'Add. Profits are growing steadily and the price has room to move up.',
 pro:['Profit has grown faster than sales for four quarters in a row.','Higher lending rates can widen margins for banks that borrow cheaply.'],
 con:['The price is only 1% below its recent high, so a short pause is likely.','Loan demand can slow if rates keep rising.'],
 chg:['A close below Rs 1,560 would move us to Hold.','A drop in profit next quarter would move us to Hold.'],
 res:[['Sep 2026',58400,12900,10,13],['Jun 2026',56900,12400,9,12],['Mar 2026',55200,12000,9,11],['Dec 2025',53800,11600,8,10]],
 kn:{mcap:1180000,pe:18,pel:15,peh:24,ind:18,eps:68.9,promo:null,insid:0.2},filings:[['Outcome of board meeting','Board meeting','2026-11-01']]},
RELIANCE:{verdict:'Trim',chance:41,lo:1210,hi:1420,s1:'Trim. The price has run ahead of profit; sell a small part and keep the rest.',
 pro:['The retail and phone businesses keep growing every quarter.'],
 con:['The oil business earns less when oil prices fall.','The price is above what the last four years of profit would suggest.'],
 chg:['A price above Rs 1,420 on strong results would move us back to Hold.','A fall below Rs 1,210 would move us to Sell.'],
 res:[['Sep 2026',251000,18800,6,4],['Jun 2026',244000,18300,5,3],['Mar 2026',261000,19400,7,5],['Dec 2025',239000,17900,4,1]],
 kn:{mcap:1812000,pe:24,pel:12,peh:20,ind:16,eps:56.5,promo:[50.3,0],insid:50.3},filings:[['Reliance Retail fund raise approved','Board meeting','2026-10-28']]},
TATASTEEL:{verdict:'Buy',chance:61,lo:150,hi:185,s1:'Buy. Steel prices are firming and the price is still below its yearly average.',
 pro:['Steel prices have started to rise after a weak summer.','The price is below its 200-day average, which is cheap by its own history.'],
 con:['Steel demand in Europe is still weak.','Debt is high, so a slow quarter hurts more.'],
 chg:['A close below Rs 150 would move us to Hold.','Two good quarters in a row would move us to Add.'],
 res:[['Sep 2026',58200,1900,2,35],['Jun 2026',56100,1100,1,-8],['Mar 2026',57400,900,-1,-20],['Dec 2025',55300,600,-3,-30]],
 kn:{mcap:202000,pe:15,pel:9,peh:16,ind:12,eps:10.8,promo:[33.2,-0.1],insid:33.2},filings:[['Change in senior management','Management','2026-11-12']]},
TCS:{verdict:'Hold',chance:55,lo:2480,hi:2830,s1:'Hold. Tech shares jumped this week; wait for a calmer price before adding.',
 pro:['Tech shares are at a 10-month high after worries about AI eased.','The company pays out most of its profit as dividends.'],
 con:['The price has risen about 5% in two days, so a dip is likely.','Customers are still careful about new tech spending.'],
 chg:['A fall to Rs 2,480 would move us to Buy.','A rise above Rs 2,830 without better results would move us to Trim.'],
 res:[['Sep 2026',66500,12600,5,4],['Jun 2026',64800,12200,4,3],['Mar 2026',64100,12400,5,6],['Dec 2025',63300,12100,4,5]],
 kn:{mcap:964000,pe:24,pel:20,peh:28,ind:24,eps:134,promo:[71.8,0],insid:71.8},filings:[['Interim dividend declared','Board meeting','2026-10-09']]}};
function callOf(sym){const sm=SAMPLE[sym];if(!sm)return null;const c=SYM[sym].close;const mid=sm.lo+(sm.hi-sm.lo)*(.35+.3*sm.chance/100);
  return{lo:sm.lo,hi:sm.hi,mid:Math.round(mid),rise:Math.round(sm.hi*1.03),sell:Math.round(sm.lo*.96),up:Math.round(c*1.07),down:Math.round(c*.93)}}
const VC={Buy:'v-buy',Add:'v-buy',Hold:'v-keep',Trim:'v-weak',Sell:'v-sell'};
const verdictOf=sym=>SAMPLE[sym]?SAMPLE[sym].verdict:'No view yet';
const vcls=sym=>VC[verdictOf(sym)]||'v-none';
const vchip=(sym,lg)=>`<span class="chip ${vcls(sym)}${lg?' lg':''}">${verdictOf(sym)}</span>`;
const own=sym=>SYM[sym]&&SYM[sym].role;
const dirOf=s=>{const ks=Object.values(s.st||{});if(!ks.length)return null;const c={good:0,bad:0,mixed:0};ks.forEach(x=>c[x.d]++);return c.bad&&!c.good?'bad':c.good&&!c.bad?'good':'mixed'};
function sortStrong(a){return [...a].sort((x,y)=>(y.w-x.w)||((y.f||0)-(x.f||0))||(Date.parse(y.at)-Date.parse(x.at)))}
const tops=()=>D.recent.filter(s=>s.top);
const ordered=a=>S.order==='latest'?[...a].sort((x,y)=>Date.parse(y.at)-Date.parse(x.at)):sortStrong(a);
function stockData(s){const st=sortStrong(s.news.map(i=>stories[i]).filter(Boolean));const mv=(s.close-s.prev)/s.prev*100;const c={good:0,bad:0,mixed:0};st.forEach(x=>c[(x.st[s.sym]||{}).d||'mixed']++);
  const sum=!st.length?'No news about this stock today.':`${st.length} stor${st.length>1?'ies':'y'} today: ${c.good} good, ${c.bad} bad, ${c.mixed} mixed for it.`;return{st,mv,sum}}
const myStocks=()=>Object.values(SYM).filter(s=>s.sym!=='KMGMILK').map(s=>({s,...stockData(s)})).sort((a,b)=>(b.st.length?b.st[0].w*100+b.st[0].f*10:0)-(a.st.length?a.st[0].w*100+a.st[0].f*10:0));
const shortName=n=>n.replace(' Limited','').replace('Tata Consultancy Services','TCS');
function tagsFor(s){const k=Object.keys(s.st||{});if(!k.length)return `<span class="tag">${s.sec?esc(s.sec):s.rg==='world'?'World, no stock named':'Whole market'}</span>`;
  return k.slice(0,4).map(x=>`<span class="tag ${own(x)?'own':''}">${esc(x)}${own(x)?' · '+ROLE[own(x)]:''}</span>`).join('')+(k.length>4?`<span class="tag">+${k.length-4}</span>`:'')}

/* ---- market data ---- */
const IX=n=>M.idx.find(i=>i.n===n);
const SECS=[...M.sectors].sort((a,b)=>b.p-a.p);
const BEST=SECS[0],WORST=SECS[SECS.length-1];
const B=M.breadth,F=M.flows,FP=M.flows_prev;
const idxWalk=i=>walk(i.n+'1m',22,i.p,i.c);
const flowWord=(nm,x)=>`${nm} ${x.net>=0?'bought':'sold'} ${cr(Math.abs(x.net))} more than they ${x.net>=0?'sold':'bought'}`;
const netS=n=>(n>=0?'+':'−')+Math.round(Math.abs(n)).toLocaleString('en-IN')+' cr';
const adBar=()=>{const t=B.advances+B.declines+B.unchanged;return `<span class="adbar" role="img" aria-label="${B.advances} shares up, ${B.declines} down"><i class="a" style="width:${B.advances/t*100}%"></i><i class="u" style="width:${Math.max(1,B.unchanged/t*100)}%"></i><i class="d" style="width:${B.declines/t*100}%"></i></span>`};
const IDX3=['Nifty 50','Nifty Bank','Nifty IT'].map(IX);

/* S1 header = the compact summary */
function mkHeader(){
  const it=i=>`<span class="mk-it"><span class="l">${esc(i.n)}${spark(idxWalk(i).slice(-12),{w:46,h:16})}</span><span class="v"><b class="num">${fmt(i.c,i.c<100?2:1)}</b><span class="num ${cl(i.p)}">${pct(i.p)}</span></span></span>`;
  return `<button class="mk-h" type="button" id="mkh" aria-expanded="${S.mkOpen}" aria-controls="mkb">
   <span class="mk-ic" title="Market today">${ico('trend')}</span>${IDX3.map(it).join('')}
   <span class="mk-it x-ad" title="Shares up vs down today"><span class="ln num"><b class="up">${fmt(B.advances)}</b> up · <b class="dn">${fmt(B.declines)}</b> down</span>${adBar()}</span>
   <span class="mk-it x-fl" title="Net buying by funds today"><span class="ln">Foreign funds <b class="${cl(F.fii.net)}">${F.fii.net>=0?'bought':'sold'} ${cr(Math.abs(F.fii.net))}</b></span><span class="ln">Indian funds <b class="${cl(F.dii.net)}">${F.dii.net>=0?'bought':'sold'} ${cr(Math.abs(F.dii.net))}</b></span></span>
   <span class="mk-it x-fs">Funds bought: foreign <b class="${cl(F.fii.net)}">${cr(F.fii.net)}</b>, Indian <b class="${cl(F.dii.net)}">${cr(F.dii.net)}</b></span>
   <span class="mk-it x-sec" title="Sectors today"><span class="ln">Best <b>${esc(BEST.n)}</b> <b class="num ${cl(BEST.p)}">${pct(BEST.p)}</b></span><span class="ln">Worst <b>${esc(WORST.n)}</b> <b class="num ${cl(WORST.p)}">${pct(WORST.p)}</b></span></span>
   <span class="chev">${ico('chev')}</span><span class="sr">${S.mkOpen?'Hide':'Show'} market details</span></button>`}

/* the detailed market view, shared by S1 body and the S2/S3 pane */
function idxCards(click){const L=[...M.idx].sort((a,b)=>Math.abs(b.p)-Math.abs(a.p));const order=['Nifty 50','Nifty Bank','Nifty IT'];L.sort((a,b)=>(order.indexOf(a.n)+1||9)-(order.indexOf(b.n)+1||9));
  return `<div class="icards">${L.map(i=>{const w=idxWalk(i);const vix=i.n==='India VIX';const m1=(w[w.length-1]-w[0])/w[0]*100;const col=i.p>=0?'var(--gain)':'var(--loss)';
   const tag=click?'button':'div';return `<${tag} class="icard" ${click?`type="button" data-sel="mk:index:${esc(i.n)}"`:''}><span class="n">${esc(i.n)}</span><span class="lv"><b class="num">${fmt(i.c,2)}</b><span class="pill num ${cl(i.p)}">${pct(i.p)}</span></span>
   <span class="ch">${spark(w,{w:160,h:40,col,area:1,fluid:1})}</span><span class="ft"><span>1 month</span><span class="num">${pct(m1)}</span></span>${vix?'<span class="ft"><span>Fear gauge: lower is calmer</span></span>':''}</${tag}>`}).join('')}</div>`}
function moversDvg(click){const g=[...M.gain].sort((a,b)=>b.p-a.p).slice(0,6),l=[...M.lose].sort((a,b)=>b.p-a.p).slice(-6);const mx=Math.max(...g.concat(l).map(x=>Math.abs(x.p)));
  const r=x=>`<${click?'button type="button"':'div'} class="dvr${click?' sel-able':''}" ${click?`data-sel="mk:mover:${x.s}"`:''} title="${esc(x.n)}"><span class="s">${esc(x.s)}</span><span class="tr"><i class="${cl(x.p)}" style="width:${Math.abs(x.p)/mx*50}%"></i></span><span class="p num ${cl(x.p)}">${pct(x.p)}</span></${click?'button':'div'}>`;
  return `<div class="dvg">${g.map(r).join('')}<div class="dvsplit"></div>${l.map(r).join('')}</div>`}
function heatGrid(click){const mxs=Math.max(...SECS.map(x=>Math.abs(x.p)));
  return `<div class="heat">${SECS.map(x=>{const a=Math.round(12+Math.abs(x.p)/mxs*48);const c=x.p>=0?'var(--gain)':'var(--loss)';
   return `<${click?'button type="button"':'div'} class="hc" ${click?`data-sel="mk:sector:${esc(x.n)}"`:''} style="background:color-mix(in oklab,${c} ${a}%,var(--surface))"><span class="hn">${esc(x.n)}</span><span class="hv num">${pct(x.p)}</span></${click?'button':'div'}>`}).join('')}</div>`}
function flowBars(prev){const mx=Math.max(F.fii.buy,F.fii.sell,F.dii.buy,F.dii.sell);
  const one=(nm,k)=>{const x=F[k],p=FP[k];return `<div><div class="who"><span>${nm}</span><span class="num ${cl(x.net)}">${netS(x.net)}</span></div>
   <div class="fb"><span>Bought</span><span class="tk"><i style="width:${x.buy/mx*100}%;background:var(--gain)"></i></span><span class="num">${cr(x.buy)}</span></div>
   <div class="fb"><span>Sold</span><span class="tk"><i style="width:${x.sell/mx*100}%;background:var(--loss)"></i></span><span class="num">${cr(x.sell)}</span></div>
   <div class="w">${flowWord(nm.split(' (')[0],x)}.${prev?` Last session (${dstr(FP.date)}): ${netS(p.net)}.`:''}</div></div>`};
  return `<div class="flw">${one('Foreign funds (FII)','fii')}${one('Indian funds (DII)','dii')}</div>`}
function breadthBlock(){const t=B.advances+B.declines+B.unchanged;return `<div class="brd">${adBar()}<div class="lg num"><span class="up">${fmt(B.advances)} up</span><span>${B.unchanged} flat</span><span class="dn">${fmt(B.declines)} down</span></div><p class="plain">${B.advances>B.declines?'Slightly more shares rose than fell':'More shares fell than rose'}: ${Math.round(B.advances/t*100)} in 100 went up.</p></div>`}
function marketDetail(o){o=o||{};
  return `<div class="mkt">${o.head?`<div class="pane-h"><div><div class="over">Market today · close of ${dstr(F.date)}</div><h2>How the market did today</h2></div></div>
   <p class="plain">Nifty 50 ${IX('Nifty 50').p>=0?'rose':'fell'} ${Math.abs(IX('Nifty 50').p).toFixed(2)}%. ${esc(BEST.n)} led, ${esc(WORST.n)} lagged. ${flowWord('Foreign funds',F.fii)}; ${flowWord('Indian funds',F.dii).replace('Indian funds','Indian funds')}.</p>`:''}
   <div class="mkt-g" ${o.head?'style="margin-top:var(--sp-4)"':''}>
   <section class="mkt-s"><h3>Indices ${smp('1-month lines are sample')}</h3><p class="sn">Today's close is real. Biggest index first.</p>${idxCards()}</section>
   <section class="mkt-s mv"><h3>Biggest movers</h3><p class="sn">Top 6 up and down, by percent. Shares under Rs 1 cr traded are left out.</p>${moversDvg()}</section>
   <section class="mkt-s sc"><h3>Sectors</h3><p class="sn">Best to worst today. Deeper colour, bigger move.</p>${heatGrid()}</section>
   <section class="mkt-s fl"><h3>Who bought and sold</h3><p class="sn">Rs crore, ${dstr(F.date)}.</p>${flowBars(true)}<h3 style="margin-top:var(--sp-5)">Shares up vs down</h3>${breadthBlock()}</section>
   </div></div>`}

/* S3: ticker */
function tickerHtml(){const t=i=>`<span class="tk"><span class="n">${i.n.replace('Nifty ','').replace('50','NIFTY 50').toUpperCase()}</span><b class="num">${fmt(i.c,0)}</b><span class="num ${cl(i.p)}">${pct(i.p)}</span></span>`;
  return `<button type="button" class="ticker" id="ticker" data-sel="market" aria-current="${S.sel==='market'&&S.nav==='market'}" aria-label="Market today: open the details">${IDX3.map(t).join('')}
   <span class="tk x-ad"><span class="n">UP/DOWN</span><b class="num">${fmt(B.advances)}:${fmt(B.declines)}</b>${adBar()}</span>
   <span class="tk x-fl"><span class="n">FII</span><b class="num ${cl(F.fii.net)}">${netS(F.fii.net)}</b><span class="n">DII</span><b class="num ${cl(F.dii.net)}">${netS(F.dii.net)}</b></span>
   <span class="tk-go">${ico('right')}</span></button>`}

/* ---- the news list (A1: stock cards with a rail; market stories as flat rows) ---- */
function toolsHtml(){return `<div class="lp-tools" id="tools"><div class="seg sm" role="group" aria-label="Which stories"><button type="button" data-tab="today" aria-pressed="${S.tab==='today'}">Today</button><button type="button" data-tab="archive" aria-pressed="${S.tab==='archive'}">Archive</button></div>
  ${S.tab==='today'?`<div class="seg sm" role="group" aria-label="Order"><button type="button" data-order="ranked" aria-pressed="${S.order==='ranked'}">Strongest first</button><button type="button" data-order="latest" aria-pressed="${S.order==='latest'}">Latest</button></div>`:`<input class="qsearch" id="q" type="search" placeholder="Search old stories" value="${esc(S.q)}" aria-label="Search the archive">`}</div>`}
function storyRow(s,sym){const e=s.st[sym]||{d:'mixed',y:''};
  return `<button type="button" class="srow sel-able" data-sel="story:${s.id}"><span class="t">${s.w===2?'<span class="big">Big story · </span>':''}${esc(s.t)}</span><span class="m"><span>${esc(s.src)}</span><span>${ago(s.at)}</span><span class="dir ${e.d}">${DIR[e.d]}</span></span>${e.y?`<span class="y" title="${esc(e.y)}">${esc(e.y)}</span>`:''}</button>`}
function flatRow(s){const tp=topicOf(s);const d=dirOf(s);
  return `<button type="button" class="frow sel-able" data-sel="story:${s.id}"><span class="tic" title="${tp.l}">${ico(tp.i)}</span><span style="min-width:0"><span class="t">${s.w===2?'<span class="big">Big story · </span>':''}${esc(s.t)}</span><span class="m"><span>${esc(s.src)}</span><span>${ago(s.at)}</span><span>${tp.l}</span>${d?`<span class="dir ${d}">${DIR[d]}</span>`:''}</span></span></button>`}
function stockCards(){return myStocks().map(({s,st,mv,sum})=>{const show=(S.order==='latest'?[...st].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)):st).slice(0,2);
  return `<div class="scard ${vcls(s.sym)}" data-card="${s.sym}"><button type="button" class="sh sel-able" data-sel="stock:${s.sym}"><span class="nm"><b>${esc(shortName(s.name))}</b>${vchip(s.sym)}<span class="role">${ROLE[s.role]}</span></span>
   <span class="px num"><b>${inr(s.close)}</b> <span class="${cl(mv)}">${pct(mv)}</span></span><span class="sum">${sum}</span></button>
   ${show.map(x=>storyRow(x,s.sym)).join('')}${st.length>2?`<button type="button" class="more" data-sel="stock:${s.sym}">${st.length-2} more in the stock pane</button>`:''}</div>`}).join('')}
function newsList(){
  if(S.tab==='archive')return archiveHtml();
  const reg=rg=>ordered(tops().filter(s=>s.rg===rg)).slice(0,10).map(flatRow).join('');
  return `<div class="lp-group">Your stocks <span class="ex">example</span><span class="sub">Verdicts are sample</span></div>${stockCards()}
   <div class="lp-group">India <span class="sub">${S.order==='latest'?'Latest first':'Strongest first'}</span></div>${reg('india')}
   <div class="lp-group">World <span class="sub">${S.order==='latest'?'Latest first':'Strongest first'}</span></div>${reg('world')}`}
function archiveHtml(){const q=S.q.trim().toLowerCase();const by={};
  D.archive.filter(s=>!q||(s.t+' '+s.src+' '+Object.keys(s.st).join(' ')).toLowerCase().includes(q)).forEach(s=>{(by[s.at.slice(0,10)]=by[s.at.slice(0,10)]||[]).push(s)});
  const days=Object.keys(by).sort().reverse();
  return `<div class="empty">Stories older than 2 trading days. ${smp('sample dates')}</div>`+(days.length?days.map(d=>`<div class="lp-group">${dstr(d)}<span class="sub">${by[d].length} stories</span></div>${sortStrong(by[d]).map(flatRow).join('')}`).join(''):`<div class="empty">No old story matches "${esc(S.q)}".</div>`)}
function pinRow(){const n=IX('Nifty 50');
  return `<button type="button" class="pin" data-sel="market"><span class="ic">${ico('trend')}</span><span style="min-width:0"><span class="t">Market today <span class="pinned">${ico('pin','sm')}</span></span>
   <span class="l">Nifty 50 <b class="num">${fmt(n.c,1)}</b> <b class="num ${cl(n.p)}">${pct(n.p)}</b> · ${esc(BEST.n)} best · ${esc(WORST.n)} worst</span>${adBar()}</span>
   <span class="r"><span class="num"><b class="up">${fmt(B.advances)}</b> up</span><span class="num"><b class="dn">${fmt(B.declines)}</b> down</span></span></button>`}
function marketList(){const mxs=Math.max(...SECS.map(x=>Math.abs(x.p)));
  const row=(sel,a,b,z)=>`<button type="button" class="mrow sel-able" data-sel="${sel}"><span class="a"><b>${a}</b>${b?`<span>${b}</span>`:''}</span><span class="z">${z}</span></button>`;
  const L=[];
  L.push(`<div class="lp-group">Indices <span class="sub">${smp('1-month lines sample')}</span></div>`);
  ['Nifty 50','Nifty Bank','Nifty IT','NIFTY Smallcap 100','India VIX'].map(IX).filter(Boolean).forEach(i=>L.push(row('mk:index:'+i.n,esc(i.n),i.n==='India VIX'?'Fear gauge':'Close today',`${spark(idxWalk(i),{w:64,h:22})}<span class="num"><b>${fmt(i.c,2)}</b></span><span class="p num ${cl(i.p)}">${pct(i.p)}</span>`)));
  L.push(`<div class="lp-group">Shares up vs down</div>`);
  L.push(row('mk:breadth',`${fmt(B.advances)} up, ${fmt(B.declines)} down`,`${B.unchanged} flat`,`<span style="width:110px">${adBar()}</span>`));
  L.push(`<div class="lp-group">Fund flows <span class="sub">Net, Rs crore</span></div>`);
  [['fii','Foreign funds (FII)'],['dii','Indian funds (DII)']].forEach(([k,n])=>L.push(row('mk:flow:'+k,n,`Bought ${cr(F[k].buy)}, sold ${cr(F[k].sell)}`,`<span class="p num ${cl(F[k].net)}">${netS(F[k].net)}</span>`)));
  const mx=Math.max(...M.gain.concat(M.lose).map(x=>Math.abs(x.p)));const mb=(p,m)=>`<span class="mb"><i class="${cl(p)}" style="width:${Math.abs(p)/m*50}%"></i></span>`;
  L.push(`<div class="lp-group">Biggest movers <span class="sub">Up, then down</span></div>`);
  [...M.gain].sort((a,b)=>b.p-a.p).slice(0,5).concat([...M.lose].sort((a,b)=>a.p-b.p).slice(0,5)).forEach(x=>L.push(row('mk:mover:'+x.s,esc(x.s),esc(shortName(x.n)),`${mb(x.p,mx)}<span class="p num ${cl(x.p)}">${pct(x.p)}</span>`)));
  L.push(`<div class="lp-group">Sectors <span class="sub">Best to worst</span></div>`);
  SECS.forEach(x=>L.push(row('mk:sector:'+x.n,esc(x.n),'',`${mb(x.p,mxs)}<span class="p num ${cl(x.p)}">${pct(x.p)}</span>`)));
  return L.join('')}

/* ---- market detail panes for S4 rows ---- */
function backBtn(){return `<button class="lp-back" type="button" data-back>${ico('back')}Back to the list</button>`}
function mkPane(k){const [,t,...rest]=k.split(':');const id=rest.join(':');
  if(t==='index'){const i=IX(id);const w=walk(i.n+'3m',64,i.p,i.c);const m1=(w[w.length-1]-w[w.length-22])/w[w.length-22]*100;
   return `<div class="pane-h"><div><div class="over">Index · close of ${dstr(F.date)}</div><h2>${esc(i.n)}</h2></div></div>
    <div class="hero"><span class="px num">${fmt(i.c,2)}</span><span class="dy num ${cl(i.p)}">${pct(i.p)} today</span></div>
    <div class="sec"><h3>Last 3 months ${smp()}</h3>${spark(w,{w:600,h:200,col:i.p>=0?'var(--gain)':'var(--loss)',area:1,fluid:1,sw:2}).replace('class="spark"','class="spark bigchart"')}
    <p class="plain">About ${pct(m1)} over the last month. The line is sample until the index history is filled in; today's close and move are real.</p></div>
    <div class="sec"><h3>The other indices today</h3>${idxCards(true)}</div>`}
  if(t==='mover'){const x=M.gain.concat(M.lose).find(m=>m.s===id);const up=x.p>=0;const list=(up?M.gain:M.lose);const rank=[...list].sort((a,b)=>up?b.p-a.p:a.p-b.p).findIndex(m=>m.s===id)+1;
   return `<div class="pane-h"><div><div class="over">${up?'Biggest rise':'Biggest fall'} #${rank} today${x.sector?' · '+esc(x.sector):''}</div><h2>${esc(shortName(x.n))}</h2></div></div>
    <div class="hero"><span class="px num">${inr(x.c)}</span><span class="dy num ${cl(x.p)}">${pct(x.p)} today</span></div>
    <p class="plain">${esc(x.s)} traded ${cr(x.t)} worth of shares today. It is not one of the stocks we follow, so we have no view and no news on it.</p>
    <div class="sec"><h3>All the biggest movers</h3><p class="plain" style="margin-bottom:8px">Top 6 up and down, by percent.</p>${moversDvg(true)}</div>`}
  if(t==='sector'){const x=SECS.find(s=>s.n===id);const rank=SECS.indexOf(x)+1;const mine=Object.values(SYM).filter(s=>s.sector&&s.sym!=='KMGMILK'&&(s.sector.includes(id)||(id==='Bank'&&/Financial/.test(s.sector))||(id==='IT'&&/Information/.test(s.sector))||(id==='Metal'&&/Metals/.test(s.sector))||(id==='Oil & Gas'&&/Oil/.test(s.sector))));
   const rel=sortStrong(tops().filter(s=>{const tp=topicOf(s).k;return {IT:'tech',Bank:'bank','Financial Services':'bank','PSU Bank':'bank',Metal:'metal','Oil & Gas':'energy',Energy:'energy',Auto:'auto',Pharma:'health',Realty:'realty'}[id]===tp})).slice(0,4);
   return `<div class="pane-h"><div><div class="over">Sector · ${rank} of ${SECS.length} today</div><h2>Nifty ${esc(x.n)}</h2></div></div>
    <div class="hero"><span class="px num ${cl(x.p)}">${pct(x.p)}</span><span class="dy t2">today</span></div>
    <div class="sec"><h3>Where it sits</h3><div class="dvg" style="margin-top:8px">${SECS.map(s=>`<button type="button" class="dvr sel-able ${s.n===id?'sel':''}" data-sel="mk:sector:${esc(s.n)}"><span class="s">${esc(s.n)}</span><span class="tr"><i class="${cl(s.p)}" style="width:${Math.abs(s.p)/Math.max(...SECS.map(z=>Math.abs(z.p)))*50}%"></i></span><span class="p num ${cl(s.p)}">${pct(s.p)}</span></button>`).join('')}</div></div>
    <div class="sec"><h3>Your stocks in it</h3>${mine.length?mine.map(s=>{const mv=(s.close-s.prev)/s.prev*100;return `<button type="button" class="lrow2 sel-able" data-sel="stock:${s.sym}"><span class="t">${esc(shortName(s.name))} ${vchip(s.sym)}</span><span class="m"><span class="num">${inr(s.close)}</span><span class="num ${cl(mv)}">${pct(mv)}</span><span>${ROLE[s.role]}</span></span></button>`}).join(''):'<p class="plain">None of the example stocks is in this sector.</p>'}</div>
    <div class="sec"><h3>Stories about it today</h3>${rel.length?rel.map(s=>`<button type="button" class="lrow2 sel-able" data-sel="story:${s.id}"><span class="t">${esc(s.t)}</span><span class="m"><span>${esc(s.src)}</span><span>${ago(s.at)}</span></span></button>`).join(''):'<p class="plain">No story about this sector today.</p>'}</div>`}
  if(t==='flow'){const nm=id==='fii'?'Foreign funds (FII)':'Indian funds (DII)';const x=F[id],p=FP[id];const mx=Math.max(x.buy,x.sell,p.buy,p.sell);
   const bars=(d,y)=>`<div style="margin-top:10px"><div class="who" style="display:flex;justify-content:space-between;font-weight:600"><span>${dstr(d)}</span><span class="num ${cl(y.net)}">${netS(y.net)} net</span></div><div class="fb"><span>Bought</span><span class="tk"><i style="width:${y.buy/mx*100}%;background:var(--gain)"></i></span><span class="num">${cr(y.buy)}</span></div><div class="fb"><span>Sold</span><span class="tk"><i style="width:${y.sell/mx*100}%;background:var(--loss)"></i></span><span class="num">${cr(y.sell)}</span></div></div>`;
   return `<div class="pane-h"><div><div class="over">Fund flows · cash market</div><h2>${nm}</h2></div></div>
    <div class="hero"><span class="px num ${cl(x.net)}">${netS(x.net)}</span><span class="dy t2">net today</span></div>
    <p class="plain">${flowWord(nm.split(' (')[0],x)} today. ${id==='fii'?'Foreign funds move the market most when they sell in size; they turned from sellers to buyers since the last session.':'Indian funds (mutual funds, insurers) have been steady buyers.'}</p>
    <div class="sec flw"><h3>Today and the last session</h3>${bars(F.date,x)}${bars(FP.date,p)}</div>
    <div class="sec"><h3>Both groups today</h3><div style="margin-top:8px">${flowBars(false)}</div></div>`}
  if(t==='breadth')return `<div class="pane-h"><div><div class="over">Market breadth · ${dstr(F.date)}</div><h2>Shares up vs down</h2></div></div>
    <div class="hero"><span class="px num"><span class="up">${fmt(B.advances)}</span> : <span class="dn">${fmt(B.declines)}</span></span></div><div class="sec">${breadthBlock()}<p class="plain">Breadth says whether a move is broad or carried by a few big names. Today Nifty 50 rose ${IX('Nifty 50').p}% while shares split almost evenly, so the rise was led by large companies, mainly in ${esc(BEST.n)}.</p></div>`;
  return ''}

/* ---- story pane ---- */
function tokens(t){return new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(' ').filter(w=>w.length>3&&!['with','from','that','this','amid','after','stock','stocks','shares','share','today','price','india','indian'].includes(w)))}
function similar(s){const a=tokens(s.t);return Object.values(stories).filter(x=>x.id!==s.id&&!(x.at.slice(0,10)<D.now.slice(0,10))).map(x=>{const b=tokens(x.t);let i=0;a.forEach(w=>{if(b.has(w))i++});return[x,i/Math.max(1,Math.min(a.size,b.size))]}).filter(p=>p[1]>=.5).map(p=>p[0])}
function summaryOf(s){const ks=Object.values(s.st||{});const tp=topicOf(s);const ctx={policy:'Interest rates and central bank decisions change what loans cost and what banks earn.',tech:'Technology shares often move together when big customers or AI news change.',bank:'Banks earn from the gap between lending and borrowing rates, so rate news matters.',energy:'Oil and gas prices decide how much energy firms earn.',metal:'Metal prices follow global demand, mainly from China and construction.',auto:'Car makers earn more when sales rise and input costs fall.',health:'Drug and hospital firms move on approvals, prices and demand.',realty:'Property shares move with home loan rates and sales.',results:'Quarterly results show whether a company is really earning more.',markets:'This is about the broad market, not one company.',world:'Global news reaches Indian shares through foreign investors, oil and the rupee.'}[tp.k];
  const g=ks.filter(x=>x.d==='good').length,b=ks.filter(x=>x.d==='bad').length;const own2=Object.keys(s.st).filter(own);
  const l1=ks.length?(own2.length?`This touches ${own2.length} of our example stocks. `:`It names ${ks.length} stock${ks.length>1?'s':''}, none in our example list. `)+(g&&!b?'It reads as good news for them.':b&&!g?'It reads as bad news for them.':'It cuts both ways for them.'):'It does not name a stock we follow.';
  return{l1,ctx}}
function storyPane(id){const s=stories[id];const ks=Object.entries(s.st||{});const tp=topicOf(s);const sm=summaryOf(s);const old=s.at.slice(0,10)<D.now.slice(0,10);
  const sim=similar(s);const all=[s,...sim].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const rel=Object.values(stories).filter(x=>x.id!==s.id&&(x.sec&&x.sec===s.sec||Object.keys(x.st).some(k=>s.st[k]))).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,4);
  return `<div class="over">${s.rg==='world'?'World':'India'} · ${tp.l}${s.w===2?' · <span class="big">Big story</span>':''} ${old?smp('sample date'):''}</div>
  <h2 style="font-size:var(--fs-title);line-height:1.25;margin-top:6px">${esc(s.t)}</h2><div class="note" style="margin-top:4px">${esc(s.src)} · ${ago(s.at)}</div>
  <div class="sec"><h3>In plain words</h3><p class="lead">${esc(sm.l1)}</p><p class="plain">${esc(sm.ctx)}</p><div style="margin-top:12px"><a class="btn" href="${esc(s.l)}" target="_blank" rel="noopener noreferrer">Read it at ${esc(s.src)}</a></div></div>
  <div class="sec"><h3>What it means for each stock</h3>${ks.length?ks.map(([k,e])=>{const t=SYM[k];const mv=t?(t.close-t.prev)/t.prev*100:null;
   return `<div class="whorow"><span class="w">${t?`<button type="button" class="tag own" data-sel="stock:${k}">${esc(k)} · ${ROLE[t.role]}</button>`:`<span class="tag">${esc(k)}</span>`}<span class="note">${esc(e.n.replace(' Limited',''))}</span><span class="dir ${e.d}">${DIR[e.d]}</span></span>${t?`<span class="num ${cl(mv)}" style="font-weight:700">${pct(mv)}</span>`:'<span></span>'}<span class="y">${esc(e.y)}</span></div>`}).join(''):'<p class="plain">This story names no stock. It can still move the market through its sector or index.</p>'}</div>
  <div class="sec"><h3>Every source</h3>${all.map(x=>`<div class="srcl"><b>${esc(x.src)}</b><span class="t2">${x.k==='wire'?'News agency or paper':'News site or blog'}</span><span class="sp"></span><span class="t2">${ago(x.at)}</span></div>`).join('')}<p class="plain">${all.length===1?'Only one source so far. We say "Big story" when several sources report the same thing.':all.length+' sources reported this story. Earliest first.'}</p></div>
  <div class="sec"><h3>Related stories</h3>${rel.length?rel.map(x=>`<button type="button" class="lrow2 sel-able" data-sel="story:${x.id}"><span class="t">${esc(x.t)}</span><span class="m"><span>${esc(x.src)}</span><span>${ago(x.at)}</span></span></button>`).join(''):'<p class="plain">No related story.</p>'}</div>`}

/* ---- stock numbers ---- */
function derived(sym){const s=SYM[sym];const n=s.c.length;const last=Date.parse(s.d[n-1]);
  const yr=[];for(let i=0;i<n;i++)if(Date.parse(s.d[i])>=last-365*864e5)yr.push(i);
  const hi=Math.max(...yr.map(i=>s.h?s.h[i]:s.c[i])),lo=Math.min(...yr.map(i=>s.l?s.l[i]:s.c[i]));
  const rec=[];for(let i=n-21;i<n-1;i++)if(i>=0&&s.v[i])rec.push(s.v[i]);const avg=rec.length?rec.reduce((a,b)=>a+b,0)/rec.length:null;
  const y0=s.c[yr[0]];const ret=(s.close-y0)/y0*100;
  const d200=[];for(let i=n-1;i>=0&&d200.length<140;i--)if(Date.parse(s.d[i])>=last-290*864e5)d200.push(s.c[i]);const ma=d200.reduce((a,b)=>a+b,0)/d200.length;
  return{hi,lo,vol:s.v[n-1],avg,ratio:avg?s.v[n-1]/avg:null,ret,ma,vsma:(s.close-ma)/ma*100}}
/* each row: k short label, long name, val, st (real|sample|coll|miss), cmp {v,min,max,z}, mean, note, why */
function numGroups(sym){const s=SYM[sym];const sm=SAMPLE[sym];const k=sm?sm.kn:null;const dv=derived(sym);const R=sm?sm.res[0]:null;
  const r=(key,long,st,val,o)=>Object.assign({key,long,st,val},o||{});const bar=(v,min,max,z)=>({v,min,max,z});
  const gp=(a,b)=>(a>=0?'+':'−')+Math.abs(a)+'%';
  return [
  ['Valuation','What you pay for the company',[
    r('Market value','Market value','sample',k&&(k.mcap>=1e5?'Rs '+(k.mcap/1e5).toFixed(2)+' lakh cr':cr(k.mcap)),{mean:'The price of the whole company: share price times the number of shares.',note:k&&(k.mcap>500000?'One of the largest companies listed':'A large company')}),
    r('P/E','Price for each Rs 1 of yearly profit','sample',k&&fmt(k.pe,1),{cmp:k&&bar(k.pe,0,Math.max(36,k.peh*1.4),[k.pel,k.peh]),note:k&&`Similar companies: ${k.pel} to ${k.peh}`,mean:'How many rupees you pay for each rupee of yearly profit. Lower is cheaper, but a low P/E can also mean slow growth.'}),
    r('Industry P/E','Middle P/E of similar companies','sample',k&&fmt(k.ind,1),{mean:'The usual P/E of similar companies. Compare it with this stock\'s own P/E.'}),
    r('EPS, last 4 quarters','Earnings per share','sample',k&&inr(k.eps,1),{mean:'Profit for each share over the last four quarters, added up from filed results.'}),
    r('P/B','Price against book value','coll',null,{why:'We pull it weekly but do not show it yet.',mean:'Share price divided by net worth per share. Below 1 can mean cheap; most useful for banks.'}),
    r('Book value / share','Book value per share','coll',null,{why:'Can be worked out from price and P/B.',mean:'What each share would get if the company sold everything and paid every debt.'}),
    r('Dividend yield','Dividend yield','coll',null,{why:'We pull the yearly dividend per share but not the yield.',mean:'Yearly dividend as a share of the price: the cash you get just for holding.'})]],
  ['Profitability','How well sales turn into profit',[
    r('Profit margin','Net profit margin','coll',null,{why:'Pulled weekly, not shown yet.',mean:'Of every Rs 100 of sales, how much stays as profit.'}),
    r('Operating margin','Operating margin','coll',null,{why:'Pulled weekly, not shown yet.',mean:'Profit from the main business before interest and tax, per Rs 100 of sales.'}),
    r('ROE','Return on equity','miss',null,{why:'Needs the balance sheet, which we do not read.',mean:'Yearly profit as a share of the owners\' money. Above 15% is usually good.'}),
    r('ROCE','Return on capital employed','miss',null,{why:'Needs the balance sheet, which we do not read.',mean:'Profit before interest and tax as a share of all money used, loans included.'})]],
  ['Growth','Is the business getting bigger',[
    r('Sales growth, last quarter','Sales growth on the same quarter a year ago','sample',R&&gp(R[3]),{cmp:R&&bar(R[3],-30,30,[0,10]),note:'Versus the same quarter last year',mean:'How much more (or less) the company sold than in the same quarter a year ago.'}),
    r('Profit growth, last quarter','Profit growth on the same quarter a year ago','sample',R&&gp(R[4]),{cmp:R&&bar(R[4],-30,40,[0,15]),note:'Versus the same quarter last year',mean:'How much more (or less) profit than in the same quarter a year ago.'}),
    r('Sales growth, 3 yrs','Yearly sales growth over 3 years','miss',null,{why:'We keep at most 8 quarters of results.',mean:'Yearly growth in sales over 3 years. Shows if growth lasts.'}),
    r('Profit growth, 3 yrs','Yearly profit growth over 3 years','miss',null,{why:'We keep at most 8 quarters of results.',mean:'Yearly growth in profit over 3 years.'})]],
  ['Balance sheet','How much it owes',[
    r('Debt to equity','Debt to equity','coll',null,{why:'Pulled weekly, not shown yet.',mean:'Money owed for every Rs 1 owners put in. Under 1 is comfortable for most firms; banks run higher.'}),
    r('Face value','Face value','miss',null,{why:'Not in our source files.',mean:'The nominal value printed on each share. It does not tell you the price.'})]],
  ['Trading','How the share trades',[
    r('52-week low / high','52-week range','real',fmt(dv.lo,0)+' / '+fmt(dv.hi,0),{cmp:bar(s.close,dv.lo,dv.hi),note:`Today's price is ${Math.round((s.close-dv.lo)/(dv.hi-dv.lo)*100)}% of the way up`,mean:'The lowest and highest price in the last year. The tick shows where today\'s price sits.'}),
    r('1-year return','Price change over one year','real',pct(dv.ret),{cmp:bar(dv.ret,-40,40,[0,15]),mean:'How much the price moved over the last year, before dividends.'}),
    r('vs 200-day average','Price against its 200-day average','real',pct(dv.vsma),{cmp:bar(dv.vsma,-25,25,[-5,5]),mean:'How far the price is above or below its average of the last 200 trading days. Far below can mean cheap by its own history.'}),
    r('Volume vs 20-day avg','Volume against its 20-day average','real',dv.ratio?dv.ratio.toFixed(1)+'×':'—',{cmp:dv.ratio?bar(Math.min(dv.ratio,3),0,3,[.8,1.2]):null,note:dv.avg?`${(dv.vol/1e5).toFixed(1)} lakh shares today`:'',mean:'Shares traded today against the average of the last 20 days. Above 1.5× means unusual interest.'}),
    r('Delivery','Share of traded shares kept, not flipped','real',s.deliv!=null?Math.round(s.deliv)+'%':'—',{cmp:s.deliv!=null?bar(s.deliv,0,100,[35,60]):null,mean:'Of all shares traded today, the share buyers kept instead of selling the same day. Higher means buyers are holding.'}),
    r('Beta','Swings against the market','coll',null,{why:'Pulled weekly, not shown yet.',mean:'1 means it moves like the market. Above 1 swings more, below 1 swings less.'})]],
  ['Ownership','Who holds the shares',[
    r('Promoters','Promoter holding','sample',k&&(k.promo?k.promo[0]+'%':'None'),{cmp:k&&k.promo?bar(k.promo[0],0,100,[40,75]):null,note:k&&(k.promo?(k.promo[1]?`${k.promo[1]>0?'Up':'Down'} ${Math.abs(k.promo[1])} points this quarter`:'Unchanged this quarter'):'Held by funds and the public'),mean:'The share held by the founding group. High and steady means the owners back it.'}),
    r('Insiders and promoters','Insiders and promoters together','sample',k&&k.insid+'%',{cmp:k?bar(k.insid,0,100,[40,75]):null,mean:'Shares held by the people who run the company.'}),
    r('Pledged','Promoter shares pledged','miss',null,{why:'The exchange gives no history; we left it out on purpose.',mean:'Shares promoters have put up to borrow money. A high share is a warning sign.'}),
    r('Funds holding','Foreign and Indian funds holding','miss',null,{why:'Our shareholding Job reads promoters only.',mean:'How much of the company foreign and Indian funds hold, and whether they are adding.'})]]]}
const SHORT={'Market value':'Market value','EPS, last 4 quarters':'EPS (4 qtrs)','Sales growth, last quarter':'Sales growth (qtr)','Profit growth, last quarter':'Profit growth (qtr)','52-week low / high':'52w low / high','vs 200-day average':'vs 200-day avg','1-year return':'1-year return'};
const gapRow=r=>r.st==='coll'||r.st==='miss'||r.val==null;
function mbar(c){if(!c)return '<span></span>';const p=v=>Math.max(0,Math.min(100,(v-c.min)/(c.max-c.min)*100));
  return `<span class="mbar" aria-hidden="true">${c.z?`<i class="z" style="left:${p(c.z[0])}%;width:${Math.max(4,p(c.z[1])-p(c.z[0]))}%"></i>`:''}<i class="m" style="left:${p(c.v)}%"></i></span>`}
const tipAttr=r=>`data-tip="${esc(JSON.stringify({t:r.long,m:r.mean,n:r.note||'',w:gapRow(r)?(r.why||''):'',s:r.st}))}"`;
function nrow(r,o){o=o||{};const key=o.short?(SHORT[r.key]||r.key):r.key;if(o.nobar&&!gapRow(r))return `<button type="button" class="nr nb" ${tipAttr(r)}><span class="k">${esc(key)}</span><span class="v">${esc(r.val)}</span></button>`;if(gapRow(r))return `<button type="button" class="nr gap" ${tipAttr(r)}><span class="k">${esc(key)}</span><span></span><span class="v">not in our data yet</span></button>`;
  return `<button type="button" class="nr" ${tipAttr(r)}><span class="k">${esc(key)}</span>${mbar(r.cmp)}<span class="v">${esc(r.val)}</span></button>`}
const grpTag=g=>g[2].some(r=>r.st==='sample'&&r.val!=null)?smp():g[2].every(r=>r.st==='real')?'':'';
function kTable(G){return `<div class="kt3">${G.map(g=>`<section class="kg"><h4>${g[0]}${grpTag(g)}</h4>${g[2].map(nrow).join('')}</section>`).join('')}</div>`}
const legend=()=>`<div class="klg"><span><span class="mbar"><i class="z" style="left:25%;width:45%"></i><i class="m" style="left:55%"></i></span>Tick: this stock · band: usual range</span><span>Hover or tap a row for its meaning</span></div>`;
const HEAD8=[['Valuation','Market value'],['Valuation','P/E'],['Valuation','Industry P/E'],['Valuation','EPS, last 4 quarters'],['Growth','Sales growth, last quarter'],['Growth','Profit growth, last quarter'],['Trading','52-week low / high'],['Ownership','Promoters']];
const K1NOTE={'Market value':'Very large company','Sales growth, last quarter':'vs a year ago','Profit growth, last quarter':'vs a year ago','52-week low / high':'Real data','Promoters':'sample'};
function k1(G){const find=(g,k)=>G.find(x=>x[0]===g)[2].find(r=>r.key===k);const H=HEAD8.map(([g,k])=>find(g,k));
  const short={'EPS, last 4 quarters':'EPS (4 qtrs)','Sales growth, last quarter':'Sales growth (qtr)','Profit growth, last quarter':'Profit growth (qtr)','52-week low / high':'52-week low / high'};
  const strip=`<div class="k1s">${H.map(r=>`<button type="button" class="k1t" ${tipAttr(r)}><div class="k">${esc(short[r.key]||r.key)}</div><div class="v">${r.val==null?'—':esc(r.val)}</div><div class="c">${esc(r.key==='P/E'&&r.note?r.note.replace('Similar companies','Peers'):K1NOTE[r.key]||(r.st==='sample'?'sample':''))}</div></button>`).join('')}</div>`;
  const rest=G.map(g=>[g[0],g[1],g[2].filter(r=>!H.includes(r))]).filter(g=>g[2].length);
  return strip+`<div class="k1g">${rest.map(g=>`<section class="k1c"><h4>${g[0]}${grpTag(g)}</h4>${g[2].map(r=>`<button type="button" class="k1r ${gapRow(r)?'gap':''}" ${tipAttr(r)}><span class="k">${esc(r.key)}</span><span class="v">${gapRow(r)?'not in our data yet':esc(r.val)}</span></button>`).join('')}</section>`).join('')}</div>`}

/* ---- stock pane ---- */
function stockPane(sym){const s=SYM[sym];const sm=SAMPLE[sym];const nov=!sm;const mv=s.close-s.prev,mvp=mv/s.prev*100;
  const news=sortStrong(s.news.map(i=>stories[i]).filter(Boolean));const fil=D.filings[sym]||[];const G=numGroups(sym);
  const ranges=`<div class="seg sm" id="ranges" role="group" aria-label="Chart range">${['1M','6M','1Y','5Y'].map(r=>`<button type="button" data-range="${r}" aria-pressed="${S.range===r}">${r}</button>`).join('')}</div>`;
  let h=`<div class="pane-h"><div style="min-width:0"><div class="over"><span>${esc(s.sym)} · ${s.ex}${s.sector?' · '+esc(s.sector):''}</span><span class="ex">${ROLE[s.role]} · example</span></div><h2>${esc(shortName(s.name))}</h2></div>
   <div class="vbox">${vchip(sym,1)}${nov?'':smp()}</div></div>
  <div class="hero"><span class="px num">${inr(s.close)}</span><span class="dy num ${cl(mv)}">${mv>=0?'+':'−'}${fmt(Math.abs(mv),2)} (${pct(mvp)}) today</span></div>
  <p class="call1 ${vcls(sym)}">${nov?'No view yet: we need more price history before we give one.':esc(sm.s1)}</p>`;
  const chartBlock=`<div class="chartwrap" id="chartwrap"></div>`;
  const cap=`<p class="plain" id="chartsay"></p><div class="fcl" id="fcl"></div>`;
  if(S.k==='k2'){const keys=[['Valuation','Market value'],['Valuation','P/E'],['Valuation','Industry P/E'],['Valuation','EPS, last 4 quarters'],['Growth','Sales growth, last quarter'],['Growth','Profit growth, last quarter'],['Trading','52-week low / high'],['Trading','1-year return'],['Trading','vs 200-day average'],['Trading','Delivery'],['Ownership','Promoters']];
    const pick=keys.map(([g,k])=>G.find(x=>x[0]===g)[2].find(r=>r.key===k));
    const rest=G.map(g=>[g[0],g[1],g[2].filter(r=>!pick.includes(r))]).filter(g=>g[2].length);
    h+=`<div class="sec"><div class="ranges" style="margin-top:0"><h3 class="sech">Price and key numbers</h3>${ranges}</div>
     <div class="k2">${chartBlock}<div class="k2col"><h4>Key numbers ${nov?'':smp()}</h4><div class="rows">${pick.map(r=>nrow(r,{short:1,nobar:1})).join('')}</div></div></div>${cap}</div>
     <div class="sec"><h3>More numbers</h3>${legend()}${kTable(rest)}</div>`}
  else{h+=`<div class="sec"><div class="ranges" style="margin-top:0"><h3 class="sech">Price</h3>${ranges}</div>${chartBlock}${cap}</div>
     <div class="sec"><h3>Numbers</h3>${S.k==='k3'?legend()+kTable(G):k1(G)}</div>`}
  h+=`<div class="sec"><h3>Our view ${nov?'':smp()}</h3>`;
  if(nov)h+=`<div class="reason"><b>No view yet</b>We hold only ${s.d.length} price days for this stock. We need about a year of prices before we give a view.</div>`;
  else h+=`<p class="lead">${esc(sm.s1)}</p><div class="tiles"><div class="tile"><div class="k">Chance it is higher in 3 months</div><div class="v">${sm.chance}%</div><p class="plain">${sm.chance>=55?'Better than even.':sm.chance>=45?'About even.':'Less than even.'} Of 100 similar past cases, ${sm.chance} ended higher.</p></div>
    <div class="tile"><div class="k">Likely range in 3 months</div><div class="v">${inr(sm.lo)} – ${inr(sm.hi)}</div><p class="plain">The cone on the chart: inside it about 8 times in 10.</p></div></div>
    <div class="two"><div><b>Reasons for</b><ul class="pl">${sm.pro.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div><div><b>Reasons against</b><ul class="pl against">${sm.con.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div></div>
    <div style="margin-top:var(--sp-4)"><b>What would change our view</b><ul class="pl change">${sm.chg.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`;
  h+=`</div><div class="sec"><h3>Results, last 4 quarters ${nov?'':smp()}</h3>`+(nov?'<p class="plain">No results filed yet.</p>':`<table class="tbl"><thead><tr><th>Quarter</th><th class="n">Sales, Rs cr</th><th class="n">Profit, Rs cr</th><th class="n">Sales</th><th class="n">Profit</th></tr></thead><tbody>${sm.res.map(r=>`<tr><td>${r[0]}</td><td class="n">${r[1].toLocaleString('en-IN')}</td><td class="n">${r[2].toLocaleString('en-IN')}</td><td class="n ${cl(r[3])}">${r[3]>=0?'+':'−'}${Math.abs(r[3])}%</td><td class="n ${cl(r[4])}">${r[4]>=0?'+':'−'}${Math.abs(r[4])}%</td></tr>`).join('')}</tbody></table><p class="plain">Growth is against the same quarter a year earlier.</p>`)+'</div>';
  h+=`<div class="sec"><h3>News about it</h3>${news.length?news.slice(0,6).map(x=>{const e=x.st[sym]||{d:'mixed',y:''};return `<button type="button" class="lrow2 sel-able" data-sel="story:${x.id}"><span class="t">${esc(x.t)}</span><span class="m"><span>${esc(x.src)}</span><span>${ago(x.at)}</span><span class="dir ${e.d}">${DIR[e.d]}</span></span><span class="y">${esc(e.y)}</span></button>`}).join('')+(news.length>6?`<p class="plain">${news.length-6} more stories today.</p>`:''):'<p class="plain">No news about this stock today.</p>'}</div>`;
  if(!nov){const k=sm.kn;h+=`<div class="sec"><h3>Promoters ${smp()}</h3><p class="plain" style="color:var(--text)">${k.promo?`The founding group owns <b class="num">${k.promo[0]}%</b>${k.promo[1]?`, ${k.promo[1]>0?'up':'down'} ${Math.abs(k.promo[1])} points since last quarter`:', unchanged since last quarter'}.`:'No single owner group. Funds and the public hold the shares, which is normal for a big bank.'}</p></div>`}
  h+=`<div class="sec"><h3>Company filings ${fil.length||nov?'':smp()}</h3>`+(fil.length?fil.map(f=>`<div class="lrow2"><span class="t">${esc(f.h)}</span><span class="m"><span>${esc(f.k)}</span><span>${dstr(f.at.slice(0,10))}</span></span></div>`).join(''):nov?'<p class="plain">No filings seen yet.</p>':sm.filings.map(f=>`<div class="lrow2"><span class="t">${esc(f[0])}</span><span class="m"><span>${f[1]}</span><span>${dstr(f[2])}</span></span></div>`).join(''))+'</div>';
  return h}

/* ---- chart with forecast cone: drawn at the wrapper's real pixel size ---- */
const RANGE_DAYS={'1M':31,'6M':183,'1Y':365,'5Y':1825};
function drawChart(){const wrap=$('#chartwrap');if(!wrap||!S.sel||!S.sel.startsWith('stock:'))return;const sym=S.sel.slice(6);const s=SYM[sym];
  const W=Math.max(200,wrap.clientWidth),H=Math.max(160,wrap.clientHeight);const last=Date.parse(s.d[s.d.length-1]);const cut=last-RANGE_DAYS[S.range]*864e5;
  const pts=[];s.d.forEach((d,i)=>{const t=Date.parse(d);if(t>=cut)pts.push([t,s.c[i]])});const say=$('#chartsay');
  if(pts.length<2){wrap.innerHTML='<p class="plain" style="padding:30px 0">Not enough price days for this range.</p>';say.textContent='';return}
  const fc=callOf(sym);const narrow=W<420;
  const L=narrow?40:50,R=8,T=12,Bm=24;const plotW=W-L-R;const bandW=fc?plotW*(narrow?.22:.24):0;const hist=plotW-bandW;
  const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);const x0=Math.min(...xs),x1=Math.max(...xs);
  let a=Math.min(...ys),b=Math.max(...ys);if(fc){a=Math.min(a,fc.lo,fc.sell,fc.down);b=Math.max(b,fc.hi,fc.rise,fc.up)}
  const pad=(b-a)*.06||1;const y0=a-pad,y1=b+pad;
  const X=t=>L+(t-x0)/(x1-x0||1)*hist,Y=v=>T+(1-(v-y0)/(y1-y0))*(H-T-Bm);const FX=d=>L+hist+d/91*bandW;
  const line=pts.map((p,i)=>(i?'L':'M')+X(p[0]).toFixed(1)+' '+Y(p[1]).toFixed(1)).join('');
  const area=line+`L${X(x1).toFixed(1)} ${H-Bm}L${X(x0).toFixed(1)} ${H-Bm}Z`;
  const col=ys[ys.length-1]>=ys[0]?'var(--gain)':'var(--loss)';
  let grid='';const nG=H>260?5:4;for(let i=0;i<nG;i++){const v=y0+(y1-y0)*(i+.5)/nG,y=Y(v);grid+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="var(--line-2)"/><text x="${L-6}" y="${y+4}" text-anchor="end">${Math.round(v).toLocaleString('en-IN')}</text>`}
  const f=p=>new Date(p).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:S.range==='5Y'||S.range==='1Y'?'2-digit':undefined,timeZone:'Asia/Kolkata'});
  const lp=pts[pts.length-1];const lx=X(lp[0]),ly=Y(lp[1]);let cone='',lv='';
  if(fc){const k=Math.sqrt(30/91);const n1=[30,lp[1]+(fc.lo-lp[1])*k,lp[1]+(fc.mid-lp[1])*k,lp[1]+(fc.hi-lp[1])*k];const nodes=[[0,lp[1],lp[1],lp[1]],n1,[91,fc.lo,fc.mid,fc.hi]];
   const poly=fn=>nodes.map(n=>FX(n[0]).toFixed(1)+','+Y(fn(n)).toFixed(1));const K=.55;
   const o80=poly(n=>n[1]).concat(poly(n=>n[3]).reverse()).join(' ');const o50=poly(n=>n[2]-(n[2]-n[1])*K).concat(poly(n=>n[2]+(n[3]-n[2])*K).reverse()).join(' ');
   cone=`<rect x="${L+hist}" y="${T}" width="${bandW}" height="${H-T-Bm}" fill="var(--c1)"/><polygon points="${o80}" fill="var(--primary)" opacity=".14"/><polygon points="${o50}" fill="var(--primary)" opacity=".28"/>
    <path d="M${nodes.map(n=>FX(n[0]).toFixed(1)+' '+Y(n[2]).toFixed(1)).join('L')}" fill="none" stroke="var(--primary)" stroke-width="2" stroke-dasharray="5 3"/>
    <line x1="${lx}" x2="${lx}" y1="${T}" y2="${H-Bm}" stroke="var(--text-2)" stroke-dasharray="2 3" opacity=".6"/>`;
   const lines=[['Could rise to',fc.rise,'var(--gain)'],['View moves up at',fc.up,'var(--text-2)'],['View moves down at',fc.down,'var(--warn)'],['Sell at once at',fc.sell,'var(--loss)']].sort((p,q)=>q[1]-p[1]);
   let prev=-99;lv=lines.map(l=>{const y=Y(l[1]);let ty=y-4;if(ty-prev<13)ty=prev+13;prev=ty;
    return `<line x1="${L}" x2="${L+hist}" y1="${y}" y2="${y}" stroke="${l[2]}" stroke-dasharray="3 4" opacity=".75"/><text class="lvl" x="${L+6}" y="${ty}" style="fill:${l[2]}">${narrow?'':l[0]+' '}${Math.round(l[1]).toLocaleString('en-IN')}</text>`}).join('')}
  wrap.innerHTML=`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Price chart for ${esc(s.name)}, ${S.range}${fc?', with our forecast':''}"><defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".22"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>${grid}${cone}
   <path d="${area}" fill="url(#ag)"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>${lv}
   <circle cx="${lx}" cy="${ly}" r="4.5" fill="${col}" stroke="var(--surface)" stroke-width="2"/><text x="${L}" y="${H-6}">${f(x0)}</text><text x="${L+hist}" y="${H-6}" text-anchor="end">${f(x1)}</text>${fc?`<text x="${W-R}" y="${H-6}" text-anchor="end">+3 months</text>`:''}
   <line id="hl" y1="${T}" y2="${H-Bm}" stroke="var(--text-2)" stroke-dasharray="3 3" visibility="hidden"/><circle id="hd" r="4" fill="var(--surface)" stroke="${col}" stroke-width="2" visibility="hidden"/></svg><div class="readout num" id="ro" hidden></div>`;
  $('#fcl').innerHTML=fc?`<span><i></i>Likely path</span><span><span class="bd"></span>Likely range, 3 months ahead</span><span>Dashed lines: prices that change our view</span>${smp()}`:'<span>No forecast drawn: we have no view for this stock yet.</span>';
  const svg=wrap.querySelector('svg'),ro=$('#ro'),hl=$('#hl'),hd=$('#hd');
  const mm=e=>{const r=svg.getBoundingClientRect();const cx=(e.touches?e.touches[0].clientX:e.clientX)-r.left;if(cx>L+hist||cx<L)return;const t=x0+(cx-L)/hist*(x1-x0);
    let bi=0,bd=1e18;pts.forEach((p,i)=>{const d=Math.abs(p[0]-t);if(d<bd){bd=d;bi=i}});const p=pts[bi];
    hl.setAttribute('x1',X(p[0]));hl.setAttribute('x2',X(p[0]));hl.setAttribute('visibility','visible');hd.setAttribute('cx',X(p[0]));hd.setAttribute('cy',Y(p[1]));hd.setAttribute('visibility','visible');ro.hidden=false;ro.textContent=f(p[0])+'  '+inr(p[1])};
  svg.addEventListener('mousemove',mm);svg.addEventListener('touchmove',mm,{passive:true});svg.addEventListener('mouseleave',()=>{hl.setAttribute('visibility','hidden');hd.setAttribute('visibility','hidden');ro.hidden=true});
  const ch=(ys[ys.length-1]-ys[0])/ys[0]*100;const lbl={'1M':'month','6M':'6 months','1Y':'year','5Y':'5 years'}[S.range];
  say.innerHTML=`Over the last ${lbl} the price went from ${inr(ys[0])} to ${inr(ys[ys.length-1])}, <b class="${cl(ch)}">${pct(ch)}</b>.${fc?` Our forecast: about ${inr(fc.mid)} in 3 months, likely between ${inr(fc.lo)} and ${inr(fc.hi)}.`:''}`}
const ro=new ResizeObserver(()=>requestAnimationFrame(drawChart));

/* ---- render ---- */
const NAVS=[['today','Today','today'],['market','Market & News','news'],['portfolio','Portfolio','case'],['watchlist','Watchlist','eye'],['ideas','Ideas','bulb'],['settings','Settings','cog']];
function renderProto(){const g=(lab,list,cur,key)=>`<div class="pg"><span class="pl">${lab}</span><div class="ps" role="group" aria-label="${lab}">${list.map(v=>`<button type="button" data-${key}="${v[0]}" aria-pressed="${cur===v[0]}" title="${v[1]}: ${v[2]}">${v[1]}<span class="lg"> ${v[2]}</span></button>`).join('')}</div></div>`;
  $('#proto').innerHTML=`<b>Prototype · round 4</b>${g('Market block',MVARS,S.m,'mv')}${g('Stock numbers',KVARS,S.k,'kv')}<button class="pt" type="button" id="theme" aria-label="Dark or light"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" style="vertical-align:-2px"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5a6.5 6.5 0 0 1 0 13z" fill="currentColor"/></svg><span class="lg"> Dark / light</span></button>`}
function renderNav(){const n=x=>`<button type="button" class="nav" data-nav="${x[0]}" ${S.nav===x[0]?'aria-current="page"':''}>${ico(x[2])}<span>${x[1]}</span></button>`;
  $('#railnav').innerHTML=NAVS.map(n).join('');$('#bar').innerHTML=NAVS.slice(0,5).map(n).join('')}
function renderTop(){const t=$('#top');t.classList.toggle('has-ticker',S.m==='s3');
  t.innerHTML=`${S.m==='s3'?tickerHtml():''}<div class="search"><input type="search" placeholder="Search stocks" aria-label="Search stocks"></div><div class="controls"><span class="note sync lbl">Kite synced at 9:12 pm</span></div>`}
function renderBlock(){const b=$('#mblock');if(S.m!=='s1'||S.nav!=='market'){b.innerHTML='';b.hidden=true;return}b.hidden=false;
  b.innerHTML=`<section class="mk ${S.mkOpen?'open':''}" aria-label="Market today">${mkHeader()}<div class="mk-b" id="mkb"><div ${S.mkOpen?'':'inert'}><div class="mk-in">${marketDetail()}</div></div></div></section>`}
function renderList(){const l=$('#list');let h='';
  const sw=S.m==='s4'?`<div class="s4sw"><div class="seg" role="group" aria-label="Show"><button type="button" data-s4="news" aria-pressed="${S.s4==='news'}">News</button><button type="button" data-s4="market" aria-pressed="${S.s4==='market'}">Market</button></div></div>`:'';
  if(S.m==='s4'&&S.s4==='market')h+=`<div class="lp-head" id="tools">${sw}<div style="height:12px"></div></div>`+marketList();
  else{h+=sw?`<div class="lp-head" id="tools">${sw}${toolsHtml().replace('id="tools"','')}</div>`:toolsHtml();if(S.m==='s2'&&S.tab==='today')h+=pinRow();h+=newsList()}
  l.innerHTML=h;const tl=$('#tools');l.style.setProperty('--tools-h',(tl?tl.offsetHeight:0)+'px');markSel()}
function markSel(){$$('#list [aria-current]').forEach(e=>e.removeAttribute('aria-current'));$$('#list .scard.sel').forEach(e=>e.classList.remove('sel'));const k=S.sel;if(!k)return;
  $$(`#list [data-sel="${CSS.escape(k)}"]`).forEach(e=>{if(!e.classList.contains('more'))e.setAttribute('aria-current','true')});
  if(k.startsWith('stock:')){const c=$(`#list [data-card="${k.slice(6)}"]`);c&&c.classList.add('sel')}
  const tk=$('#ticker');if(tk)tk.setAttribute('aria-current',k==='market')}
function renderPane(){const p=$('#pane');const k=S.sel||'';let h=backBtn();
  if(k==='market')h+=marketDetail({head:1});
  else if(k.startsWith('mk:'))h+=mkPane(k);
  else if(k.startsWith('stock:'))h+=stockPane(k.slice(6));
  else if(k.startsWith('story:'))h+=storyPane(k.slice(6));
  p.innerHTML=h;p.scrollTop=0;p.classList.toggle('pane-wide',p.clientWidth>=1000);
  const cw=$('#chartwrap');ro.disconnect();if(cw){ro.observe(cw);drawChart()}}
function renderPage(){const pg=$('#page');
  if(S.nav!=='market'){$('#lp').hidden=true;$('#mblock').hidden=true;let ph=$('#ph');if(!ph){ph=document.createElement('div');ph.id='ph';pg.appendChild(ph)}ph.hidden=false;
    const nm=NAVS.find(n=>n[0]===S.nav)[1];ph.innerHTML=`<div class="placeholder card-ph"><div><h2>${nm}</h2><p>This tab is outside the prototype.${S.m==='s3'?' The market ticker above stays on every tab; click it to open the market view.':''}</p></div></div>`;return}
  const ph=$('#ph');if(ph)ph.hidden=true;$('#lp').hidden=false;renderBlock();renderList();renderPane();$('#lp').dataset.open=S.open?'pane':'list'}
function defaultSel(){if(S.m==='s2')return 'market';if(S.m==='s4'&&S.s4==='market')return 'mk:index:Nifty 50';return 'stock:'+myStocks()[0].s.sym}
function renderAll(){renderProto();renderNav();renderTop();renderPage()}
function select(k,open){S.sel=k;markSel();renderPane();if(open&&matchMedia('(max-width:720px)').matches){S.open=true;$('#lp').dataset.open='pane';window.scrollTo(0,0)}}

/* ---- tooltip for numbers ---- */
const tip=document.createElement('div');tip.className='tip';tip.setAttribute('role','tooltip');document.body.appendChild(tip);
function showTip(el){let d;try{d=JSON.parse(el.dataset.tip)}catch(e){return}
  tip.innerHTML=`<b>${esc(d.t)}</b>${esc(d.m)}${d.n?`<span class="w">${esc(d.n)}</span>`:''}${d.w?`<span class="w">Not in our data yet: ${esc(d.w)}</span>`:''}${d.s==='sample'?'<span class="w">Sample value</span>':''}`;
  const r=el.getBoundingClientRect();tip.style.left='0px';tip.style.top='0px';tip.classList.add('on');const tw=tip.offsetWidth,th=tip.offsetHeight;
  let x=Math.min(window.innerWidth-tw-8,Math.max(8,r.left+r.width/2-tw/2));let y=r.top-th-8;if(y<8)y=r.bottom+8;tip.style.left=x+'px';tip.style.top=y+'px'}
const hideTip=()=>tip.classList.remove('on');
document.addEventListener('mouseover',e=>{const el=e.target.closest&&e.target.closest('[data-tip]');if(el)showTip(el);else hideTip()});
document.addEventListener('focusin',e=>{const el=e.target.closest&&e.target.closest('[data-tip]');if(el)showTip(el);else hideTip()});
document.addEventListener('scroll',hideTip,true);

/* ---- wiring ---- */
document.addEventListener('click',e=>{const t=e.target;
  const mv=t.closest('[data-mv]');if(mv){S.m=mv.dataset.mv;S.tab='today';S.s4='news';S.open=false;S.nav='market';S.sel=defaultSel();if(S.m!=='s2'&&S.sel==='market')S.sel=defaultSel();renderAll();return}
  const kv=t.closest('[data-kv]');if(kv){S.k=kv.dataset.kv;if(!S.sel||!S.sel.startsWith('stock:')){if(S.m==='s4')S.s4='news';S.sel='stock:'+myStocks()[0].s.sym}S.nav='market';renderAll();return}
  if(t.closest('#theme')){const r=document.documentElement;const dark=r.dataset.theme?r.dataset.theme==='dark':matchMedia('(prefers-color-scheme:dark)').matches;r.dataset.theme=dark?'light':'dark';drawChart();return}
  if(t.closest('#mkh')){S.mkOpen=!S.mkOpen;const mk=$('.mk');mk.classList.toggle('open',S.mkOpen);$('#mkh').setAttribute('aria-expanded',S.mkOpen);const inn=$('#mkb>div');if(S.mkOpen)inn.removeAttribute('inert');else inn.setAttribute('inert','');$('#mkh .sr').textContent=(S.mkOpen?'Hide':'Show')+' market details';return}
  const nv=t.closest('[data-nav]');if(nv){S.nav=nv.dataset.nav;renderNav();renderPage();return}
  if(t.closest('[data-back]')){S.open=false;$('#lp').dataset.open='list';return}
  const rg=t.closest('[data-range]');if(rg){S.range=rg.dataset.range;$$('#ranges button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.range===S.range));drawChart();return}
  const s4=t.closest('[data-s4]');if(s4){S.s4=s4.dataset.s4;S.sel=defaultSel();renderList();renderPane();return}
  const tb=t.closest('[data-tab]');if(tb){S.tab=tb.dataset.tab;renderList();return}
  const od=t.closest('[data-order]');if(od){S.order=od.dataset.order;renderList();return}
  const tip2=t.closest('[data-tip]');if(tip2){showTip(tip2);return}
  const sel=t.closest('[data-sel]');if(sel){if(S.nav!=='market'){S.nav='market';renderNav();renderPage()}select(sel.dataset.sel,true)}});
document.addEventListener('input',e=>{if(e.target.id==='q'){S.q=e.target.value;const pos=e.target.selectionStart;renderList();const q=$('#q');q.focus();q.setSelectionRange(pos,pos)}});
document.addEventListener('keydown',e=>{if(e.target.matches('input'))return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){const it=$$('#list [data-sel]').filter(x=>x.offsetParent!==null&&!x.classList.contains('more'));if(!it.length)return;e.preventDefault();
    let i=it.findIndex(x=>x.dataset.sel===S.sel);i=e.key==='ArrowDown'?Math.min(it.length-1,i+1):Math.max(0,i<0?0:i-1);select(it[i].dataset.sel,false);it[i].focus({preventScroll:true});it[i].scrollIntoView({block:'nearest'})}
  if(e.key==='Escape'){S.open=false;$('#lp').dataset.open='list';hideTip()}});
window.addEventListener('resize',()=>{const p=$('#pane');if(p)p.classList.toggle('pane-wide',p.clientWidth>=1000)});
(function init(){const u=new URLSearchParams(location.search);if(u.get('m'))S.m=u.get('m');if(u.get('k'))S.k=u.get('k');if(u.get('open'))S.mkOpen=true;if(u.get('s4'))S.s4=u.get('s4');
  if(u.get('theme'))document.documentElement.dataset.theme=u.get('theme');S.sel=u.get('sel')||defaultSel();if(u.get('pane'))S.open=true;renderAll()})();
