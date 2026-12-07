// Hard checks for round 4: node check4.cjs noshots (prints a table: horizontal scroll, overflow, block height, first 3 news bottoms, JS errors).
// usage: node check.js [shots]  -> runs hard checks for every variant, saves screenshots to ./s4
const {chromium}=require('playwright');
const URL='file://'+require('path').resolve(__dirname,'round4.html');
const SHOTS=process.argv[2]!=='noshots';
const combos=[['s1','k3'],['s2','k3'],['s3','k3'],['s4','k3'],['s1','k1'],['s1','k2']];
(async()=>{const b=await chromium.launch();const out=[];
for(const theme of ['light','dark'])for(const [w,h] of [[1440,900],[400,860]])for(const [m,k] of combos){
  const p=await b.newPage({viewport:{width:w,height:h}});const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',c=>{if(c.type()==='error')errs.push(c.text())});
  const kvar=k!=='k3';
  await p.goto(`${URL}?m=${m}&k=${k}&theme=${theme}`);await p.waitForTimeout(500);
  const r=await p.evaluate(({m,k})=>{const vw=innerWidth;const res={};
    res.hscroll=document.documentElement.scrollWidth>vw?`scrollWidth ${document.documentElement.scrollWidth}>${vw}`:'ok';
    const clipped=el=>{for(let a=el.parentElement;a&&a!==document.body;a=a.parentElement){const s=getComputedStyle(a);if(s.overflowX!=='visible'&&s.overflowX!=='clip'||s.overflow==='hidden')return a}return null};
    const bad=[];for(const pane of document.querySelectorAll('.lp-list,.lp-pane,.mk,.top,.proto')){if(pane.offsetParent===null&&getComputedStyle(pane).position!=='fixed')continue;const pr=pane.getBoundingClientRect();
      for(const el of pane.querySelectorAll('*')){if(el.closest('[inert]'))continue;const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
        const c=clipped(el);if(c&&c!==pane&&pane.contains(c)){const cr=c.getBoundingClientRect();if(r.right<=cr.right+1&&r.left>=cr.left-1)continue;if(c.scrollWidth<=c.clientWidth+1)continue}
        if(r.right>pr.right+1||r.left<pr.left-1)bad.push((pane.className.split(' ')[0])+'>'+el.tagName+'.'+String(el.className.baseVal??el.className).slice(0,30)+` ${Math.round(r.left)}-${Math.round(r.right)} vs ${Math.round(pr.left)}-${Math.round(pr.right)}`)}
      if(pane.scrollWidth>pane.clientWidth+1)bad.push(pane.className+` scrollWidth ${pane.scrollWidth}>${pane.clientWidth}`)}
    res.overflow=bad.length?bad.slice(0,4).join(' | ')+(bad.length>4?` (+${bad.length-4})`:''):'ok';
    const blk=m==='s1'?document.querySelector('.mk'):m==='s2'?document.querySelector('.pin'):m==='s3'?document.querySelector('#ticker'):document.querySelector('.s4sw');
    res.block=blk?Math.round(blk.getBoundingClientRect().height):'none';
    const st=[...document.querySelectorAll('#list [data-sel^="story:"]')].slice(0,3).map(e=>Math.round(e.getBoundingClientRect().bottom));
    res.news3=st.join(',')+(st.length===3&&st.every(x=>x<=innerHeight)?' ok':' FAIL');
    return res},{m,k});
  r.errs=errs.length?errs.join(';'):'ok';
  out.push({theme,w,m,k,...r});
  if(SHOTS){const n=`${m}-${k}-${w}-${theme}`;await p.screenshot({path:`s4/${n}.png`});
    if(w===1440&&m==='s1'&&k==='k3'){await p.click('#mkh');await p.waitForTimeout(500);await p.screenshot({path:`s4/s1open-${w}-${theme}.png`});await p.click('#mkh');await p.waitForTimeout(400);}
    if(kvar||m==='s1'){// scroll pane so numbers are in view
      if(w===1440){await p.evaluate(()=>{const s=document.querySelector('#pane .kt3,#pane .k1s,#pane .k2').closest('.sec');const p=document.querySelector('#pane');p.scrollTop=s.offsetTop-12});await p.waitForTimeout(250);await p.screenshot({path:`s4/${n}-pane.png`})}
      else{await p.click('#list .sh');await p.waitForTimeout(400);await p.evaluate(()=>{const s=document.querySelector('#pane .kt3,#pane .k1s,#pane .k2').closest('.sec');window.scrollTo(0,s.getBoundingClientRect().top+scrollY-8)});await p.waitForTimeout(250);await p.screenshot({path:`s4/${n}-pane.png`,fullPage:false})}}
    if(w===1440&&kvar&&theme==='light'){const ph=await p.evaluate(()=>{const p=document.querySelector('#pane');p.style.maxHeight='none';p.style.position='static';return p.scrollHeight});await p.waitForTimeout(300);await (await p.$('#pane')).screenshot({path:`s4/${n}-full.png`})}
  }
  await p.close()}
console.table(out);await b.close()})();
