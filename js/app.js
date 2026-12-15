{
const $=s=>document.querySelector(s);
const LN={vol:{n:'Volume',d:1,lo:0,hi:1,c:'#38c6ff'},low:{n:'Bass',d:1,lo:0,hi:1,c:'#ffd166'},mid:{n:'Mids',d:1,lo:0,hi:1,c:'#f4a261'},high:{n:'Highs',d:1,lo:0,hi:1,c:'#e9c46a'},filt:{n:'Filter',d:0,lo:-1,hi:1,c:'#f15bb5'},echo:{n:'Echo',d:0,lo:0,hi:1,c:'#9b7bff'},verb:{n:'Reverb',d:0,lo:0,hi:1,c:'#2ee6c5'}};
const KEYS=Object.keys(LN);
const newDeck=()=>({songId:null,name:'',bpm:174,offset:0,inBar:0,lanes:Object.fromEntries(KEYS.map(k=>[k,[]])),loops:[]});
let S={decks:[newDeck(),newDeck()],bIn:32,len:16,echo:0.75,lane:'vol',play:24,va:16,vb:56,mixBpm:0,keyLock:true,loud:true,savedAt:0};
const bufs=[null,null],pk=[null,null];
let hist=[],fut=[];

// ---------- persistence & undo ----------
let svT=0,lastSnap=0;
function save(){S.savedAt=Date.now();const j=JSON.stringify(S);try{localStorage.setItem('mixlab1',j)}catch(e){}
  clearTimeout(svT);svT=setTimeout(async()=>{await dbPut('kv',j,'project');
    if(Date.now()-lastSnap>60000){lastSnap=Date.now();const sn=(await dbGet('kv','snaps'))||[];sn.unshift({t:Date.now(),s:j});await dbPut('kv',sn.slice(0,30),'snaps');snapList()}
    $('#saveInfo').textContent='Saved on this device at '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'.'},400)}
try{const j=JSON.parse(localStorage.getItem('mixlab1')||'null');if(j&&j.decks)S=Object.assign(S,j)}catch(e){}
S.decks.forEach(d=>{if(!('songId' in d))d.songId=null});

// ---------- storage (IndexedDB) ----------
let DB=null;
function idb(){return new Promise(res=>{try{const r=indexedDB.open('mixlab',1);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('songs',{keyPath:'id'});d.createObjectStore('files');d.createObjectStore('kv')};r.onsuccess=()=>res(r.result);r.onerror=()=>res(null);r.onblocked=()=>res(null)}catch(e){res(null)}})}
function tx(st,mode,fn){return new Promise(res=>{if(!DB)return res(null);try{const t=DB.transaction(st,mode),r=fn(t.objectStore(st));t.oncomplete=()=>res(r&&r.result!==undefined?r.result:null);t.onerror=t.onabort=()=>res(null)}catch(e){res(null)}})}
const dbPut=(st,v,k)=>tx(st,'readwrite',o=>k===undefined?o.put(v):o.put(v,k));
const dbGet=(st,k)=>tx(st,'readonly',o=>o.get(k));
const dbAll=st=>tx(st,'readonly',o=>o.getAll());
const dbDel=(st,k)=>tx(st,'readwrite',o=>o.delete(k));
async function snapList(){const sn=(await dbGet('kv','snaps'))||[];$('#snaps').innerHTML=sn.length?sn.map((x,k)=>`<option value="${k}">${new Date(x.t).toLocaleString([], {weekday:'short',hour:'2-digit',minute:'2-digit'})}</option>`).join(''):'<option>No earlier versions yet</option>';$('#snapGo').disabled=!sn.length}
$('#snapGo').onclick=async()=>{const sn=(await dbGet('kv','snaps'))||[];const x=sn[+$('#snaps').value];if(!x)return;snap();restore(x.s);toast('Restored the version from '+new Date(x.t).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'.')};
const snap=()=>{hist.push(JSON.stringify(S));if(hist.length>200)hist.shift();fut=[]};
function restore(str){const v={va:S.va,vb:S.vb,play:S.play};S=Object.assign(JSON.parse(str),v);ensureDecks();syncUI();changed()}
$('#undo').onclick=()=>{if(!hist.length)return;fut.push(JSON.stringify(S));restore(hist.pop())};
$('#redo').onclick=()=>{if(!fut.length)return;hist.push(JSON.stringify(S));restore(fut.pop())};

// ---------- timing ----------
const mBpm=()=>S.mixBpm||S.decks[0].bpm||174;
const spb=()=>240/mBpm();
const sBar=i=>240/S.decks[i].bpm;
const songBars=i=>bufs[i]?(bufs[i].duration-S.decks[i].offset)/sBar(i):0;
const clipStart=i=>i?S.bIn:0;
function parsePat(p){return String(p).trim().split(/[\s,]+/).map(t=>{const m=t.split('/');return m.length==2?(+m[0])/(+m[1]):+t}).filter(x=>x>0&&x<=64)}
function segs(i){
  if(!bufs[i])return[];
  const d=S.decks[i],st=clipStart(i),out=[];let t=st,sb=d.inBar;
  const loops=d.loops.filter(l=>l.at>=st).sort((x,y)=>x.at-y.at);
  for(const l of loops){
    if(l.at<t)continue;
    if(l.at>t){out.push({t0:t,t1:l.at,sb});sb+=l.at-t;t=l.at}
    let last=0;for(const len of parsePat(l.pat)){out.push({t0:t,t1:t+len,sb,loop:len});t+=len;last=len}
    sb+=last;
  }
  const rest=songBars(i)-sb;if(rest>0)out.push({t0:t,t1:t+rest,sb});
  return out;
}
function songBarAt(sg,t){for(const s of sg)if(t>=s.t0&&t<s.t1)return s.sb+(t-s.t0);return null}

// ---------- lanes ----------
function lv(p,d,t){if(!p.length)return d;if(t<p[0][0])return p[0][1];for(let k=1;k<p.length;k++){const[x1,y1]=p[k];if(t<x1){const[x0,y0]=p[k-1];return y0+(y1-y0)*(t-x0)/(x1-x0)}}return p[p.length-1][1]}
const eqdb=v=>v>=0.999?0:-40*Math.pow(1-Math.max(0,v),1.3);
const MAPS={vol:[['vol','gain',v=>v*v]],low:[['low','gain',eqdb]],mid:[['mid','gain',eqdb]],high:[['high','gain',eqdb]],
 filt:[['lp','frequency',v=>v<0?20000*Math.pow(0.004,-v):20000],['hp','frequency',v=>v>0?20*Math.pow(300,v):10]],
 echo:[['es','gain',v=>v*0.8]],verb:[['rs','gain',v=>v*0.9]]};
function schedLane(param,p,d,map,from,to,t0){
  const at=b=>t0+(b-from)*spb();
  param.cancelScheduledValues(0);param.setValueAtTime(map(lv(p,d,from)),t0);
  let prev=from;
  for(let k=0;k<p.length;k++){
    const[x,y]=p[k];if(x<=from)continue;if(x>to)break;
    if(k>0&&p[k-1][0]===x&&p[k-1][0]>from){param.setValueAtTime(map(y),at(x));prev=x;continue}
    const n=Math.max(1,Math.min(256,Math.ceil((x-prev)*16)));
    for(let j=1;j<=n;j++){const b=prev+(x-prev)*j/n;param.linearRampToValueAtTime(map(j===n?y:lv(p,d,b)),at(b))}
    prev=x;
  }
}

// ---------- audio graph ----------
let IR=null;
function makeIR(ctx){const sr=ctx.sampleRate,n=Math.floor(sr*2.4),b=ctx.createBuffer(2,n,sr);for(let c=0;c<2;c++){const a=b.getChannelData(c);for(let i=0;i<n;i++)a[i]=(Math.random()*2-1)*Math.pow(1-i/n,3)}return b}
function graph(ctx,offline){
  const master=ctx.createGain();master.gain.value=0.85;
  const comp=ctx.createDynamicsCompressor();comp.threshold.value=-8;comp.knee.value=6;comp.ratio.value=10;comp.attack.value=0.003;comp.release.value=0.2;
  master.connect(comp);comp.connect(ctx.destination);
  const ir=makeIR(ctx);
  const decks=[0,1].map(i=>{
    const N={inp:ctx.createGain()};
    N.low=ctx.createBiquadFilter();N.low.type='lowshelf';N.low.frequency.value=180;
    N.mid=ctx.createBiquadFilter();N.mid.type='peaking';N.mid.frequency.value=1000;N.mid.Q.value=0.7;
    N.high=ctx.createBiquadFilter();N.high.type='highshelf';N.high.frequency.value=3500;
    N.hp=ctx.createBiquadFilter();N.hp.type='highpass';N.hp.Q.value=0.9;
    N.lp=ctx.createBiquadFilter();N.lp.type='lowpass';N.lp.Q.value=0.9;
    N.vol=ctx.createGain();
    N.inp.connect(N.low);N.low.connect(N.mid);N.mid.connect(N.high);N.high.connect(N.hp);N.hp.connect(N.lp);N.lp.connect(N.vol);N.ms=ctx.createGain();N.vol.connect(N.ms);N.ms.connect(master);
    N.es=ctx.createGain();N.es.gain.value=0;const dl=ctx.createDelay(4);dl.delayTime.value=S.echo*60/mBpm();
    const fb=ctx.createGain();fb.gain.value=0.5;const ef=ctx.createBiquadFilter();ef.type='highpass';ef.frequency.value=300;
    N.ms.connect(N.es);N.es.connect(dl);dl.connect(ef);ef.connect(fb);fb.connect(dl);ef.connect(master);
    N.rs=ctx.createGain();N.rs.gain.value=0;const cv=ctx.createConvolver();cv.buffer=ir;N.ms.connect(N.rs);N.rs.connect(cv);cv.connect(master);
    N.ms.gain.value=offline?1:(audible(i)?1:0);
    return N;
  });
  return{master,decks};
}
function schedule(ctx,g,from,to,t0){
  const srcs=[],k=spb();
  [0,1].forEach(i=>{
    if(!bufs[i])return;const d=S.decks[i],E=eff(i),b=E.buf,r=E.rate,N=g.decks[i];N.inp.gain.value=trim(i);
    for(const s of segs(i)){
      const a=Math.max(s.t0,from),e=Math.min(s.t1,to);if(e<=a)continue;
      let off=E.sec(s.sb+(a-s.t0)),when=t0+(a-from)*k,dur=(e-a)*k;
      if(off<0){const skip=-off/r;when+=skip;dur-=skip;off=0}
      if(dur<=0.004||off>=b.duration)continue;
      const src=ctx.createBufferSource();src.buffer=b;src.playbackRate.value=r;
      const sg=ctx.createGain(),f=0.003;sg.gain.setValueAtTime(0,when);sg.gain.linearRampToValueAtTime(1,when+f);sg.gain.setValueAtTime(1,when+dur-f);sg.gain.linearRampToValueAtTime(0,when+dur);
      src.connect(sg);sg.connect(N.inp);src.start(when,off,dur*r);srcs.push(src);
    }
    for(const key of KEYS)for(const[node,prm,map]of MAPS[key])schedLane(N[node][prm],d.lanes[key],LN[key].d,map,from,to,t0);
  });
  return srcs;
}
let actx=null,live=null;
function ctx(){if(!actx)actx=new(window.AudioContext||window.webkitAudioContext)();return actx}
function play(){
  if(live)return stop();
  if(!bufs[0]&&!bufs[1])return toast('Load a song first, or try the demo loops.');
  const c=ctx();c.resume();const g=graph(c),t0=c.currentTime+0.08,from=S.play;
  live={g,t0,from,srcs:schedule(c,g,from,from+4000,t0)};
  $('#play').textContent='■ Stop';tick();
}
function stop(keep){if(!live)return;live.srcs.forEach(s=>{try{s.stop()}catch(e){}});const m=live.g.master;setTimeout(()=>m.disconnect(),50);if(!keep)S.play=livePos();live=null;$('#play').textContent='▶ Play';draw()}
const livePos=()=>live?live.from+Math.max(0,actx.currentTime-live.t0)/spb():S.play;
function restart(){if(!live)return;const p=livePos();stop(true);S.play=p;play()}
function tick(){if(!live)return;const p=livePos();
  if(p>S.vb-0.1*(S.vb-S.va)||p<S.va){const w=S.vb-S.va;S.va=p-0.2*w;S.vb=S.va+w;dirty=true}
  draw();requestAnimationFrame(tick)}
$('#play').onclick=play;
$('#toTr').onclick=()=>{const was=!!live;if(was)stop(true);S.play=S.bIn-4;const w=S.vb-S.va;S.va=S.play-2;S.vb=S.va+w;dirty=true;if(was)play();else draw()};

// ---------- worker ----------
let WK=null,wid=0;const wcb=new Map();
try{WK=new Worker('js/worker.js?v=2');WK.onmessage=e=>{const m=e.data,c=wcb.get(m.id);if(!c)return;if(m.type==='progress'){c.prog&&c.prog(m.p);return}wcb.delete(m.id);m.type==='error'?c.rej(new Error(m.message)):c.res(m)};WK.onerror=()=>{}}catch(e){WK=null}
const work=(msg,tr,prog)=>new Promise((res,rej)=>{if(!WK)return rej(new Error('Analysis is not available in this browser'));const id=++wid;wcb.set(id,{res,rej,prog});WK.postMessage({...msg,id},tr||[])});
async function analyzeBuf(b){
  const L=b.getChannelData(0).slice(),R=(b.numberOfChannels>1?b.getChannelData(1):b.getChannelData(0)).slice();
  const dsr=11025,oc=new OfflineAudioContext(1,Math.ceil(b.duration*dsr),dsr),sN=oc.createBufferSource();sN.buffer=b;sN.connect(oc.destination);sN.start();
  const ds=(await oc.startRendering()).getChannelData(0);
  return (await work({type:'analyze',sr:b.sampleRate,ch:[L,R],ds,dsr},[L.buffer,R.buffer,ds.buffer])).result;
}

// ---------- library ----------
const LIB=new Map(),FILES=new Map(),DEC=new Map();let queue=[],busy=false;
const songName=f=>f.name.replace(/\.[^.]+$/,'').replace(/_/g,' ');
async function addFiles(list){
  let added=0;
  for(const f of list){
    if([...LIB.values()].some(r=>r.name===songName(f)&&r.size===f.size))continue;
    const id='s'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
    const rec={id,name:songName(f),size:f.size,added:Date.now(),status:'queued'};
    LIB.set(id,rec);FILES.set(id,f);await dbPut('files',f,id);await dbPut('songs',rec);queue.push(id);added++;
  }
  renderLib();runQueue();if(added)toast('Added '+added+' song'+(added>1?'s':'')+'. Analysing…');
}
$('#fadd').onchange=e=>{addFiles([...e.target.files]);e.target.value=''};
async function fileOf(id){return FILES.get(id)||await dbGet('files',id)}
async function decode(id){
  if(DEC.has(id))return DEC.get(id);
  const f=await fileOf(id);if(!f)throw new Error('The song file is missing. Add it again.');
  const b=await ctx().decodeAudioData(await f.arrayBuffer());DEC.set(id,b);return b;
}
async function runQueue(){
  if(busy)return;busy=true;
  while(queue.length){
    const id=queue.shift(),rec=LIB.get(id);if(!rec)continue;
    rec.status='analysing';renderLib();
    try{
      const b=await decode(id),r=await analyzeBuf(b);
      Object.assign(rec,{status:'ready',dur:b.duration,bpm:r.bpm,offset:r.offset,key:r.key,lufs:r.lufs,peak:r.peak,pf:r.peaks.f,pl:r.peaks.l});
      if(!deckUses(id))DEC.delete(id);
    }catch(e){rec.status='error';rec.err=String(e.message||e)}
    await dbPut('songs',rec);renderLib();syncUI();if(SP.cur)plRender();
  }
  busy=false;
}
const deckUses=id=>S.decks.some(d=>d.songId===id);
async function loadLib(){
  DB=await idb();
  if(!DB){$('#libinfo').textContent='This browser is not letting Mix Lab store songs here, so songs need adding again after a reload.';return}
  try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(e){}
  for(const r of (await dbAll('songs'))||[]){LIB.set(r.id,r);if(r.status!=='ready'&&r.status!=='error'){r.status='queued';queue.push(r.id)}}
  const pj=await dbGet('kv','project');
  if(pj){try{const j=JSON.parse(pj);if(j.decks&&(j.savedAt||0)>(S.savedAt||0))S=Object.assign(S,j)}catch(e){}}
  renderLib();syncUI();ensureDecks();runQueue();snapList();
}
function camNum(k){return k&&+String(k).slice(0,-1)}
function keyOk(a,b){if(!a||!b)return false;const na=camNum(a),nb=camNum(b),la=a.slice(-1),lb=b.slice(-1);if(na===nb)return true;return la===lb&&((na-nb+12)%12===1||(nb-na+12)%12===1)}
const fmtT=s=>Math.floor(s/60)+':'+String(Math.round(s%60)).padStart(2,'0');
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function renderLib(){
  const q=$('#lq').value.trim().toLowerCase(),ka=LIB.get(S.decks[0].songId)?.key?.camelot;
  const rows=[...LIB.values()].filter(r=>!r.demo&&(!q||r.name.toLowerCase().includes(q))).sort((a,b)=>a.name.localeCompare(b.name));
  $('#lib').innerHTML=rows.map(r=>{
    const meta=r.status==='ready'?`${r.bpm} BPM · <span class="key ${ka&&r.id!==S.decks[0].songId&&keyOk(ka,r.key.camelot)?'ok':''}" title="${esc(r.key.name)}">${esc(r.key.camelot)}</span> · ${r.lufs} LUFS · ${fmtT(r.dur)}`:r.status==='error'?'Could not read this file':r.status==='analysing'?'Analysing…':'Waiting to analyse…';
    const ok=r.status==='ready';
    return `<div class="song"><div class="t"><div>${esc(r.name)}</div><div class="m">${meta}</div></div><button class="sm" data-load="0" data-id="${r.id}" ${ok?'':'disabled'} aria-label="Load on deck A">A</button><button class="sm" data-load="1" data-id="${r.id}" ${ok?'':'disabled'} aria-label="Load on deck B">B</button><button class="sm" data-del="${r.id}" aria-label="Remove song">✕</button></div>`}).join('')||'<p class="hint">No songs yet. Add MP3, WAV, FLAC, AIFF or M4A files.</p>';
}
$('#lq').oninput=renderLib;
$('#lib').onclick=async e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.load){loadDeck(+b.dataset.load,b.dataset.id);document.getElementById('d'+b.dataset.load).scrollIntoView({behavior:'smooth',block:'nearest'})}
  if(b.dataset.del){const id=b.dataset.del;if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='Sure?';setTimeout(()=>{b.dataset.sure='';b.textContent='✕'},3000);return}
    LIB.delete(id);FILES.delete(id);DEC.delete(id);await dbDel('songs',id);await dbDel('files',id);S.decks.forEach((d,i)=>{if(d.songId===id){d.songId=null;bufs[i]=null;pk[i]=null}});renderLib();syncUI();changed()}
};

// ---------- decks ----------
async function loadDeck(i,id,keep){
  const rec=LIB.get(id);if(!rec||rec.status!=='ready')return;
  stop();
  try{
    const b=await decode(id);bufs[i]=b;pk[i]={f:rec.pf,l:rec.pl,rate:100};
    const d=S.decks[i];
    if(!keep){snap();Object.assign(d,{songId:id,name:rec.name,bpm:rec.bpm,offset:rec.offset,inBar:0});
      if(i===1&&bufs[0]){const a=songBars(0);S.bIn=Math.max(16,Math.floor((a-S.decks[0].inBar-32)/4)*4)}fitView()}
    for(const k of [...DEC.keys()])if(!deckUses(k)&&!queue.includes(k)&&!LIB.get(k)?.demo)DEC.delete(k);
    syncUI();renderLib();changed();prepAll();
    if(!keep)toast(rec.name+': '+rec.bpm+' BPM, key '+rec.key.camelot);
  }catch(e){toast(String(e.message||e))}
}
function ensureDecks(){S.decks.forEach((d,i)=>{if(d.songId&&LIB.get(d.songId)?.status==='ready'&&bufs[i]!==DEC.get(d.songId))loadDeck(i,d.songId,true)})}
const TARGET=-9;
function trim(i){if(!S.loud)return 1;const r=LIB.get(S.decks[i].songId);if(!r||r.lufs==null||r.lufs<-60)return 1;return Math.max(0.25,Math.min(2,Math.pow(10,(TARGET-r.lufs)/20)))}

// ---------- key lock (pitch-locked tempo) ----------
const SC=new Map(),sp=[null,null];
const ratio=i=>mBpm()/S.decks[i].bpm;
const skey=i=>S.decks[i].songId+'@'+ratio(i).toFixed(5);
function eff(i){
  const d=S.decks[i],r=ratio(i),st=S.keyLock&&Math.abs(r-1)>1e-4?SC.get(skey(i)):null;
  if(st instanceof AudioBuffer)return{buf:st,sec:x=>(d.offset+x*sBar(i))/r,rate:1,lock:true};
  return{buf:bufs[i],sec:x=>d.offset+x*sBar(i),rate:r,lock:false};
}
function prepAll(){[0,1].forEach(prep)}
async function prep(i){
  const b=bufs[i],d=S.decks[i];if(!b||!S.keyLock||!d.songId)return deckStatus(i);
  const r=ratio(i);if(Math.abs(r-1)<=1e-4||SC.has(skey(i)))return deckStatus(i);
  const key=skey(i);SC.set(key,'pending');
  for(const k of [...SC.keys()])if(k!==key&&k!==skey(1-i)&&SC.get(k)!=='pending')SC.delete(k);
  const ch=[0,1].map(c=>(b.numberOfChannels>c?b.getChannelData(c):b.getChannelData(0)).slice());
  sp[i]=0;deckStatus(i);
  try{const m=await work({type:'stretch',ch,ratio:r},ch.map(a=>a.buffer),p=>{sp[i]=p;deckStatus(i)});
    const nb=ctx().createBuffer(2,m.ch[0].length,b.sampleRate);nb.copyToChannel(m.ch[0],0);nb.copyToChannel(m.ch[1],1);SC.set(key,nb);
  }catch(e){SC.delete(key)}
  sp[i]=null;deckStatus(i);if(live)restart();
}
function deckStatus(i){
  const el=document.querySelector('#d'+i+' [data-k=st]'),d=S.decks[i],rec=LIB.get(d.songId);if(!el)return;
  if(!bufs[i]){el.textContent='';return}
  const r=ratio(i),pct=((r-1)*100);let t=`Key <b>${esc(rec?.key?.camelot||'?')}</b>${rec?.key?' ('+esc(rec.key.name)+')':''} · ${rec?.lufs!=null?rec.lufs+' LUFS':''}`;
  if(Math.abs(r-1)>1e-4)t+=` · tempo ${pct>0?'+':''}${pct.toFixed(1)}% to ${+mBpm().toFixed(2)}`+(S.keyLock?(sp[i]!=null?` · key lock preparing ${Math.round(sp[i]*100)}%`:eff(i).lock?' · key lock on':''):' · pitch follows tempo');
  if(i===1&&S.decks[0].songId&&rec?.key){const ka=LIB.get(S.decks[0].songId)?.key?.camelot;if(ka)t+=keyOk(ka,rec.key.camelot)?' · <span class="tag">keys match</span>':' · keys may clash'}
  el.innerHTML=t;
}
$('#klock').onclick=()=>{snap();S.keyLock=!S.keyLock;prepAll();changed()};
$('#lbal').onclick=()=>{snap();S.loud=!S.loud;changed()};
$('#mixBpm').onchange=e=>{const v=+e.target.value;snap();S.mixBpm=v>40&&v<300?v:0;prepAll();changed()};

// demo loops: synthesized drum & bass, no copyrighted audio
async function demo(){
  stop();toast('Building demo loops…');
  const mk=async(bpm,bars,root,seed)=>{
    const sr=44100,bt=60/bpm,len=bars*4*bt+1,oc=new OfflineAudioContext(2,Math.ceil(len*sr),sr);
    const out=oc.createGain();out.gain.value=0.7;out.connect(oc.destination);
    const nb=oc.createBuffer(1,sr,sr);const nd=nb.getChannelData(0);for(let i=0;i<sr;i++)nd[i]=Math.random()*2-1;
    const kick=t=>{const o=oc.createOscillator(),g=oc.createGain();o.frequency.setValueAtTime(160,t);o.frequency.exponentialRampToValueAtTime(42,t+0.12);g.gain.setValueAtTime(1,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.35);o.connect(g);g.connect(out);o.start(t);o.stop(t+0.4)};
    const noise=(t,d,f,v,type)=>{const s=oc.createBufferSource(),h=oc.createBiquadFilter(),g=oc.createGain();s.buffer=nb;h.type=type||'highpass';h.frequency.value=f;g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(0.001,t+d);s.connect(h);h.connect(g);g.connect(out);s.start(t,Math.random()*0.5);s.stop(t+d+0.02)};
    const snare=t=>{noise(t,0.22,1200,0.7,'bandpass');const o=oc.createOscillator(),g=oc.createGain();o.frequency.value=190;g.gain.setValueAtTime(0.5,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.12);o.connect(g);g.connect(out);o.start(t);o.stop(t+0.15)};
    const bass=oc.createGain();bass.gain.value=0;const bl=oc.createBiquadFilter();bl.type='lowpass';bl.frequency.value=380;bl.Q.value=6;bl.connect(bass);bass.connect(out);
    const o1=oc.createOscillator(),o2=oc.createOscillator();o1.type=o2.type='sawtooth';o2.detune.value=14;o1.connect(bl);o2.connect(bl);o1.start(0);o2.start(0);
    const notes=seed?[0,0,3,-2]:[0,5,3,-4];
    for(let b=0;b<bars;b++){
      const t=b*4*bt,drop=b>=16&&!(b>=48&&b<56),full=b>=8;
      kick(t);if(full)kick(t+2.5*bt);
      if(full){snare(t+bt);snare(t+3*bt)}
      for(let h=0;h<8;h++)noise(t+h*bt/2,0.05,8000,h%2?0.18:0.1);
      const f=root*Math.pow(2,notes[(b>>2)%4]/12);o1.frequency.setValueAtTime(f,t);o2.frequency.setValueAtTime(f,t);
      bass.gain.setValueAtTime(drop?0.55:0,t);
      bl.frequency.setValueAtTime(drop?380:200,t);bl.frequency.linearRampToValueAtTime(drop?900:200,t+2*bt);bl.frequency.linearRampToValueAtTime(drop?300:200,t+4*bt);
      if(b%16===15)for(let r=0;r<8;r++)snare(t+r*bt/2);
    }
    return oc.startRendering();
  };
  const[a,b]=await Promise.all([mk(174,64,43.65,0),mk(172,64,49,1)]);
  for(const[id,buf,name]of[['demoA',a,'Demo loop A (174)'],['demoB',b,'Demo loop B (172)']]){
    const r=await analyzeBuf(buf);DEC.set(id,buf);
    LIB.set(id,{id,name,demo:true,status:'ready',dur:buf.duration,bpm:r.bpm,offset:r.offset,key:r.key,lufs:r.lufs,peak:r.peak,pf:r.peaks.f,pl:r.peaks.l});
  }
  await loadDeck(0,'demoA');await loadDeck(1,'demoB');
  S.bIn=32;S.len=16;preset('bass',true);S.play=28;fitView();syncUI();changed();
}
$('#demo').onclick=demo;

// ---------- canvas ----------
const cv=$('#cv'),cx=cv.getContext('2d');let W=0,H=0,dpr=1,dirty=true;const layer=document.createElement('canvas'),lx=layer.getContext('2d');
const RU=26;
function resize(){dpr=window.devicePixelRatio||1;W=cv.clientWidth;H=cv.clientHeight;cv.width=layer.width=W*dpr;cv.height=layer.height=H*dpr;dirty=true;draw()}
const cvo=new ResizeObserver(resize);cvo.observe(cv);
const xOf=t=>(t-S.va)/(S.vb-S.va)*W,tOf=x=>S.va+x/W*(S.vb-S.va);
const half=i=>{const h=(H-RU)/2;return{y0:RU+i*h,h}};
function yOf(i,v){const{y0,h}=half(i),L=LN[S.lane==='loops'?'vol':S.lane];return y0+10+(1-(v-L.lo)/(L.hi-L.lo))*(h-20)}
function vOf(i,y){const{y0,h}=half(i),L=LN[S.lane];const v=L.hi-(y-y0-10)/(h-20)*(L.hi-L.lo);return Math.max(L.lo,Math.min(L.hi,v))}
function drawLayer(){
  const c=lx;c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
  const ppb=W/(S.vb-S.va);
  c.fillStyle='rgba(255,255,255,0.04)';c.fillRect(xOf(S.bIn),RU,xOf(S.bIn+S.len)-xOf(S.bIn),H-RU);
  for(let i=0;i<2;i++){
    const{y0,h}=half(i),col=i?'#ff8a3d':'#38c6ff',mid=y0+h/2,sg=segs(i),p=pk[i];
    c.fillStyle='#0f1219';c.fillRect(0,y0+1,W,h-2);
    if(p){
      const d=S.decks[i],sb=sBar(i),step=(S.vb-S.va)/W;
      for(let x=0;x<W;x++){
        const t=tOf(x),s=songBarAt(sg,t);if(s===null)continue;
        const sec=d.offset+s*sb,i0=Math.max(0,Math.floor(sec*p.rate)),i1=Math.max(i0+1,Math.floor((sec+step*sb)*p.rate));
        let mf=0,ml=0;for(let q=i0;q<i1&&q<p.f.length;q++){if(p.f[q]>mf)mf=p.f[q];if(p.l[q]>ml)ml=p.l[q]}
        const vol=lv(d.lanes.vol,1,t),A=(h/2-6);
        c.fillStyle=i?'rgba(255,138,61,0.75)':'rgba(56,198,255,0.75)';c.globalAlpha=0.25+0.75*vol;
        const hf=Math.min(1,mf*0.9)*A;c.fillRect(x,mid-hf,1,hf*2);
        c.fillStyle=i?'#ffd9bd':'#cfefff';const hl=Math.min(1,ml*1.3)*A*0.85;c.fillRect(x,mid-hl,1,hl*2);c.globalAlpha=1;
      }
      for(const s of sg)if(s.loop){const x0=xOf(s.t0),x1=xOf(s.t1);if(x1<0||x0>W)continue;c.fillStyle='rgba(47,224,138,0.16)';c.fillRect(x0,y0+1,x1-x0,h-2);c.strokeStyle='#2fe08a';c.lineWidth=1;c.strokeRect(x0+0.5,y0+1.5,x1-x0-1,h-3);if(x1-x0>18){c.fillStyle='#2fe08a';c.font='600 11px Inter';c.fillText(fmtB(s.loop),x0+4,y0+14)}}
      const cs=xOf(clipStart(i));if(cs>=0&&cs<=W){c.fillStyle=col;c.fillRect(cs-1,y0,2,h)}
    }else{c.fillStyle='#8c95a8';c.font='13px Inter';c.fillText(i?'Deck B: load a song':'Deck A: load a song',12,mid+4)}
  }
  // grid
  const bstep=ppb<6?16:ppb<14?4:1;
  for(let b=Math.floor(S.va/bstep)*bstep;b<=S.vb;b+=bstep){
    const x=Math.round(xOf(b))+0.5;const strong=b%16===0,mid4=b%4===0;
    c.strokeStyle=strong?'rgba(255,255,255,0.32)':mid4?'rgba(255,255,255,0.16)':'rgba(255,255,255,0.07)';c.lineWidth=1;c.beginPath();c.moveTo(x,RU);c.lineTo(x,H);c.stroke();
    if(mid4||ppb>40){c.fillStyle=strong?'#e9edf4':'#8c95a8';c.font=(strong?'600 ':'')+'11px Inter';c.fillText(String(b),x+3,17)}
  }
  if(ppb>48)for(let b=Math.floor(S.va);b<=S.vb;b+=0.25){if(b%1===0)continue;const x=Math.round(xOf(b))+0.5;c.strokeStyle='rgba(255,255,255,0.04)';c.beginPath();c.moveTo(x,RU);c.lineTo(x,H);c.stroke()}
  // lane curves
  if(S.lane!=='loops'){
    const L=LN[S.lane];
    for(let i=0;i<2;i++){
      const pts=S.decks[i].lanes[S.lane],{y0,h}=half(i);
      c.save();c.beginPath();c.rect(0,y0,W,h);c.clip();
      c.strokeStyle=L.c;c.lineWidth=2;c.beginPath();
      c.moveTo(0,yOf(i,lv(pts,L.d,S.va)));for(const[x,y]of pts)c.lineTo(xOf(x),yOf(i,y));c.lineTo(W,yOf(i,lv(pts,L.d,S.vb)));c.stroke();
      if(L.lo<0){c.strokeStyle='rgba(255,255,255,0.15)';c.setLineDash([4,4]);c.beginPath();c.moveTo(0,yOf(i,0));c.lineTo(W,yOf(i,0));c.stroke();c.setLineDash([])}
      for(const pt of pts){const x=xOf(pt[0]),y=yOf(i,pt[1]);if(x<-10||x>W+10)continue;const tw=twinOf(pts,pt);c.beginPath();c.arc(x,y,pt===selPt?8:tw?5:6,0,7);c.fillStyle=pt===selPt?'#fff':'#0c0e13';c.fill();c.lineWidth=2;c.strokeStyle=L.c;c.stroke()}
      for(const[a,b]of steps(pts)){const x=xOf(a[0]);if(x<-10||x>W+10)continue;const y=(yOf(i,a[1])+yOf(i,b[1]))/2;c.fillStyle=selPt===a||selPt===b?'#fff':L.c;c.fillRect(x-7,y-7,14,14);c.strokeStyle='#0c0e13';c.lineWidth=2;c.strokeRect(x-7,y-7,14,14)}
      c.restore();
    }
  }
  for(let i=0;i<2;i++){const{y0,h}=half(i);if(!audible(i)){c.fillStyle='rgba(12,14,19,0.55)';c.fillRect(0,y0,W,h)}c.fillStyle=i?'#ff8a3d':'#38c6ff';c.font='700 12px Inter';c.fillText((i?'B':'A')+(!audible(i)?' · muted':S.solo[i]?' · solo':''),8,y0+h-8)}
  c.fillStyle='#151922';c.fillRect(0,0,W,RU-1);
  for(let b=Math.floor(S.va/bstep)*bstep;b<=S.vb;b+=bstep){const x=xOf(b);if(b%4===0||ppb>40){c.fillStyle=b%16===0?'#e9edf4':'#8c95a8';c.font=(b%16===0?'600 ':'')+'11px Inter';c.fillText(String(b),x+3,17)}}
  const tx0=xOf(S.bIn),tx1=xOf(S.bIn+S.len);c.fillStyle='rgba(255,138,61,0.5)';c.fillRect(tx0,RU-4,tx1-tx0,3);
}
function draw(){
  if(!W)return;if(dirty){drawLayer();dirty=false}
  cx.setTransform(1,0,0,1,0,0);cx.clearRect(0,0,cv.width,cv.height);cx.drawImage(layer,0,0);
  cx.setTransform(dpr,0,0,dpr,0,0);const p=livePos(),x=xOf(p);
  cx.fillStyle='#2fe08a';cx.fillRect(x-1,0,2,H);cx.beginPath();cx.moveTo(x-6,0);cx.lineTo(x+6,0);cx.lineTo(x,8);cx.fill();
  $('#pos').textContent='bar '+p.toFixed(2).replace(/0$/,'');drawMini();
}
const fmtB=v=>v>=1?String(v):v===0.5?'½':v===0.25?'¼':v===0.125?'⅛':String(v);
function fitView(){const a=S.bIn-8,b=S.bIn+S.len+8;S.va=a;S.vb=Math.max(a+8,b);dirty=true}

// ---------- pointer ----------
let selPt=null,selDeck=0,drag=null,ptrs=new Map(),lastTap={t:0,pt:null};
const snapv=()=>+$('#snap').value;const sn=t=>Math.round(t/snapv())*snapv();
let hardCut=false;
$('#step').onclick=()=>{hardCut=!hardCut;$('#step').textContent='Hard cut: '+(hardCut?'on':'off');$('#step').classList.toggle('on',hardCut)};
function twinOf(pts,pt){const k=pts.indexOf(pt);return(k>0&&pts[k-1][0]===pt[0])?pts[k-1]:(k<pts.length-1&&pts[k+1][0]===pt[0])?pts[k+1]:null}
function steps(pts){const o=[];for(let k=1;k<pts.length;k++)if(pts[k][0]===pts[k-1][0])o.push([pts[k-1],pts[k]]);return o}
function hit(i,x,y){
  const pts=S.decks[i].lanes[S.lane];
  for(const[a,b]of steps(pts)){const hx=xOf(a[0]),hy=(yOf(i,a[1])+yOf(i,b[1]))/2;if(Math.abs(hx-x)<14&&Math.abs(hy-y)<14)return{kind:'step',pts:[a,b],pt:b}}
  let best=null,bd=20;for(const pt of pts){const d=Math.hypot(xOf(pt[0])-x,yOf(i,pt[1])-y);if(d<bd){bd=d;best=pt}}
  if(!best)return null;return twinOf(pts,best)?{kind:'end',pt:best,pts:[best,twinOf(pts,best)]}:{kind:'pt',pt:best,pts:[best]};
}
function vsnap(v,free){
  if(free)return v;const L=LN[S.lane],r=L.hi-L.lo,mid=L.lo<0?0:(L.lo+L.hi)/2;
  if(Math.abs(v-mid)<r*0.07)return mid;
  for(let k=0;k<=4;k++){const g=L.lo+r*k/4;if(Math.abs(v-g)<r*0.035)return g}
  return v;
}
const local=e=>{const r=cv.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]};
const snapT=(t,e)=>e&&e.altKey?t:sn(t);
cv.addEventListener('pointerdown',e=>{
  cv.setPointerCapture(e.pointerId);const[x,y]=local(e);ptrs.set(e.pointerId,{x,y});
  if(ptrs.size===2){const[a,b]=[...ptrs.values()];drag={pinch:true,d0:Math.abs(a.x-b.x)||1,va:S.va,vb:S.vb,cx:tOf((a.x+b.x)/2)};return}
  if(Math.abs(x-xOf(livePos()))<9&&y<RU+40){drag={head:true};return}
  if(y<RU){drag={ruler:true,x0:x,va:S.va,vb:S.vb};return}
  const i=y<RU+(H-RU)/2?0:1;
  if(S.lane==='loops'){drag={tap:true,i,x0:x,y0:y,loop:true};return}
  const h=hit(i,x,y);
  if(h){
    const now=performance.now();
    if(lastTap.pt===h.pt&&now-lastTap.t<350){snap();h.pts.forEach(p=>delPt(i,p,true));selPt=null;showSel();changed();lastTap={t:0,pt:null};drag=null;return}
    lastTap={t:now,pt:h.pt};snap();selPt=h.pt;selDeck=i;
    drag={h,i,moved:false};showSel();dirty=true;draw();return;
  }
  drag={tap:true,i,x0:x,y0:y,t0:tOf(x),bIn0:S.bIn,in0:S.decks[i].inBar};
});
cv.addEventListener('pointermove',e=>{
  if(!ptrs.has(e.pointerId)||!drag)return;const[x,y]=local(e);ptrs.set(e.pointerId,{x,y});
  if(drag.pinch){if(ptrs.size<2)return;const[a,b]=[...ptrs.values()];const r=drag.d0/(Math.abs(a.x-b.x)||1);const w=Math.max(2,Math.min(400,(drag.vb-drag.va)*r));const f=(drag.cx-drag.va)/(drag.vb-drag.va);S.va=drag.cx-f*w;S.vb=S.va+w;dirty=true;draw();return}
  if(drag.head){seekTo(snapT(tOf(x),e),true);return}
  if(drag.ruler){const dx=x-drag.x0;if(Math.abs(dx)>6||drag.pan){drag.pan=true;const w=drag.vb-drag.va;S.va=drag.va-dx/W*w;S.vb=S.va+w;dirty=true;draw()}return}
  if(drag.h){const{h}=drag;
    if(h.kind!=='end'){const nx=snapT(tOf(x),e);h.pts.forEach(p=>p[0]=nx)}
    if(h.kind!=='step')h.pt[1]=vsnap(vOf(drag.i,y),e.altKey);
    drag.moved=true;sortL(drag.i);showSel();dirty=true;draw();return}
  if(drag.tap&&!drag.loop){const dx=x-drag.x0;
    if(!drag.move&&Math.abs(dx)>8){if(!bufs[drag.i]){drag.pan=true;drag.va=S.va;drag.vb=S.vb}else{drag.move=true;snap()}}
    if(drag.pan){const w=drag.vb-drag.va;S.va=drag.va-dx/W*w;S.vb=S.va+w;dirty=true;draw();return}
    if(drag.move){const q=e.shiftKey?0.25:1,d=Math.round((tOf(x)-drag.t0)/q)*q;moveSong(drag.i,drag,d);dirty=true;draw();$('#sel').textContent=drag.i?'Deck B comes in at bar '+S.bIn:'Deck A starts from its bar '+S.decks[0].inBar}}
});
function moveSong(i,dg,d){
  if(i===1){const nb=dg.bIn0+d,diff=nb-S.bIn;if(!diff)return;S.bIn=nb;const D=S.decks[1];for(const k of KEYS)D.lanes[k].forEach(p=>p[0]+=diff);D.loops.forEach(l=>l.at+=diff)}
  else S.decks[0].inBar=dg.in0-d;
}
const up=e=>{
  ptrs.delete(e.pointerId);if(!drag)return;
  if(drag.pinch){if(ptrs.size===0)drag=null;return}
  if(drag.h){if(drag.moved)changed();else hist.pop()}
  else if(drag.head){}
  else if(drag.ruler){if(!drag.pan){const[x]=local(e);seekTo(snapT(tOf(x),e))}}
  else if(drag.move){changed()}
  else if(drag.tap&&!drag.pan){
    const[x,y]=local(e);
    if(drag.loop){$('#ldeck').value=drag.i;$('#lat').value=sn(tOf(x))}
    else{snap();addPt(drag.i,snapT(tOf(x),e),vsnap(vOf(drag.i,y),e.altKey))}
  }
  drag=null;
};
cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
cv.addEventListener('wheel',e=>{e.preventDefault();const[x]=local(e);if(e.ctrlKey||Math.abs(e.deltaY)>Math.abs(e.deltaX)){zoom(Math.exp(e.deltaY*0.002),tOf(x))}else{const w=S.vb-S.va;S.va+=e.deltaX/W*w;S.vb+=e.deltaX/W*w;dirty=true;draw()}},{passive:false});
function zoom(f,c){const w=Math.max(2,Math.min(400,(S.vb-S.va)*f));c=c??(S.va+S.vb)/2;const r=(c-S.va)/(S.vb-S.va);S.va=c-r*w;S.vb=S.va+w;dirty=true;draw()}
$('#zi').onclick=()=>zoom(0.6);$('#zo').onclick=()=>zoom(1/0.6);
let seekT=0;
function seekTo(t,dragging){t=Math.max(-8,t);if(live){if(dragging){clearTimeout(seekT);S.play=t;seekT=setTimeout(()=>{stop(true);S.play=t;play()},120);draw()}else{stop(true);S.play=t;play()}}else{S.play=t;draw()}}
function sortL(i){S.decks[i].lanes[S.lane].sort((a,b)=>a[0]-b[0])}
function addPt(i,x,v){
  const pts=S.decks[i].lanes[S.lane],L=LN[S.lane];
  if(hardCut){const before=lv(pts,L.d,x-1e-6);pts.push([x,before],[x,v]);selPt=pts[pts.length-1]}
  else{const pt=[x,v];pts.push(pt);selPt=pt}
  selDeck=i;sortL(i);showSel();changed();
}
function delPt(i,pt,quiet){const pts=S.decks[i].lanes[S.lane];const k=pts.indexOf(pt);if(k>=0)pts.splice(k,1);if(quiet)return;selPt=null;showSel();changed()}
function showSel(){
  const el=$('#sel');$('#delpt').disabled=!selPt;
  if(!selPt||S.lane==='loops'){el.textContent='';return}
  const L=LN[S.lane];const v=selPt[1];
  const txt=S.lane==='vol'?Math.round(v*100)+'%':S.lane==='filt'?(Math.abs(v)<0.02?'off':v<0?'low-pass '+Math.round(-v*100)+'%':'high-pass '+Math.round(v*100)+'%'):['low','mid','high'].includes(S.lane)?(eqdb(v)>-0.5?'0 dB':Math.round(eqdb(v))+' dB'):Math.round(v*100)+'%';
  el.textContent=(selDeck?'Deck B':'Deck A')+' · '+L.n+' point at bar '+(+selPt[0].toFixed(3))+' → '+txt;
}
$('#delpt').onclick=()=>{if(!selPt)return;snap();const tw=twinOf(S.decks[selDeck].lanes[S.lane],selPt);if(tw)delPt(selDeck,tw,true);delPt(selDeck,selPt)};
$('#clrl').onclick=()=>{if(S.lane==='loops')return;snap();S.decks.forEach(d=>d.lanes[S.lane]=[]);selPt=null;showSel();changed()};

// ---------- tabs ----------
function tabs(){
  const t=[...KEYS.map(k=>[k,LN[k].n,LN[k].c]),['loops','Loops','#2fe08a']];
  $('#tabs').innerHTML=t.map(([k,n,c])=>`<button data-l="${k}" style="--lc:${c}" class="${S.lane===k?'on':''}">${n}</button>`).join('');
}
$('#tabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;S.lane=b.dataset.l;selPt=null;showSel();tabs();$('#loopsec').hidden=S.lane!=='loops';dirty=true;draw();save()};

// ---------- mute / solo ----------
if(!S.mute)S.mute=[false,false];if(!S.solo)S.solo=[false,false];
function audible(i){const so=S.solo||[],mu=S.mute||[];return so.some(Boolean)?!!so[i]:!mu[i]}
function msUI(){document.querySelectorAll('[data-ms]').forEach(b=>{const[k,i]=b.dataset.ms.split(':');b.classList.toggle('on',!!(S[k]&&S[k][+i]))});
  if(live)live.g.decks.forEach((N,i)=>N.ms.gain.setTargetAtTime(audible(i)?1:0,actx.currentTime,0.01));dirty=true;draw()}
document.querySelectorAll('[data-ms]').forEach(b=>b.onclick=()=>{const[k,i]=b.dataset.ms.split(':');if(!S[k])S[k]=[false,false];S[k][+i]=!S[k][+i];msUI();save()});

// ---------- overview strip ----------
const mini=$('#mini'),mx=mini.getContext('2d');
function mRange(){let a=Math.min(-4,S.bIn-8),b=S.bIn+S.len+16;[0,1].forEach(i=>{const sg=segs(i);if(sg.length)b=Math.max(b,sg[sg.length-1].t1+4)});return[a,b]}
function drawMini(){
  const w=mini.clientWidth,h=mini.clientHeight;if(!w)return;mini.width=w*dpr;mini.height=h*dpr;mx.setTransform(dpr,0,0,dpr,0,0);
  const[a,b]=mRange(),X=t=>(t-a)/(b-a)*w;mx.fillStyle='#0f1219';mx.fillRect(0,0,w,h);
  [0,1].forEach(i=>{const sg=segs(i);if(!sg.length)return;mx.fillStyle=i?'rgba(255,138,61,.75)':'rgba(56,198,255,.75)';mx.fillRect(X(sg[0].t0),4+i*(h/2-2),X(sg[sg.length-1].t1)-X(sg[0].t0),h/2-6)});
  mx.fillStyle='rgba(255,255,255,.12)';mx.fillRect(X(S.bIn),0,X(S.bIn+S.len)-X(S.bIn),h);
  mx.strokeStyle='#e9edf4';mx.lineWidth=2;mx.strokeRect(X(S.va)+1,1,Math.max(4,X(S.vb)-X(S.va)-2),h-2);
  mx.fillStyle='#2fe08a';mx.fillRect(X(livePos())-1,0,2,h);
}
const miniGo=e=>{const r=mini.getBoundingClientRect(),[a,b]=mRange(),t=a+(e.clientX-r.left)/r.width*(b-a),w=S.vb-S.va;S.va=t-w/2;S.vb=S.va+w;dirty=true;draw()};
mini.addEventListener('pointerdown',e=>{mini.setPointerCapture(e.pointerId);miniGo(e)});
mini.addEventListener('pointermove',e=>{if(e.buttons||e.pointerType==='touch'&&mini.hasPointerCapture(e.pointerId))miniGo(e)});

// ---------- loops ----------
$('#lpre').onchange=()=>{$('#lpat').value=$('#lpre').value};
$('#ladd').onclick=()=>{
  const i=+$('#ldeck').value,at=+$('#lat').value,pat=$('#lpat').value;
  if(!parsePat(pat).length)return toast('Type loop lengths like: 4 4 2 2 1 1');
  if(!isFinite(at)||$('#lat').value==='')return toast('Tap a deck in the editor to choose where the loop starts.');
  if(at<clipStart(i))return toast('That deck is not playing yet at bar '+at+'.');
  snap();S.decks[i].loops.push({at,pat:parsePat(pat).join(' ')});changed();
};
function loopList(){
  const rows=[];S.decks.forEach((d,i)=>d.loops.forEach((l,k)=>{const tot=parsePat(l.pat).reduce((a,b)=>a+b,0);rows.push(`<div><span><b style="color:${i?'var(--b)':'var(--a)'}">Deck ${i?'B':'A'}</b> · bar ${l.at} · ${parsePat(l.pat).map(fmtB).join(' → ')} <span class="hint">(${tot} bars)</span></span><button class="sm" data-i="${i}" data-k="${k}">Remove</button></div>`)}));
  $('#llist').innerHTML=rows.join('')||'<p class="hint">No loops yet.</p>';
}
$('#llist').onclick=e=>{const b=e.target.closest('button');if(!b)return;snap();S.decks[+b.dataset.i].loops.splice(+b.dataset.k,1);changed()};

// ---------- presets ----------
const PRE=[['xfade','Smooth crossfade'],['bass','Bass swap'],['filter','Filter blend'],['double','Double drop'],['chops','Drop swap chops'],['echo','Echo out'],['clear','Clear all']];
$('#presets').innerHTML=PRE.map(([k,n])=>`<button class="sm" data-p="${k}">${n}</button>`).join('');
$('#presets').onclick=e=>{const b=e.target.closest('button');if(b)preset(b.dataset.p)};
function preset(name,quiet){
  if(!quiet)snap();
  const X=S.bIn,L=S.len,E=X+L,M=X+L/2,A=S.decks[0].lanes,B=S.decks[1].lanes;
  for(const k of KEYS){A[k]=[];B[k]=[]}
  if(name==='xfade'){A.vol=[[X,1],[E,0]];B.vol=[[X,0],[E,1]]}
  if(name==='bass'){B.vol=[[X,0],[X+L/4,1]];A.vol=[[M,1],[E,0]];A.low=[[M,1],[M,0]];B.low=[[M,0],[M,1]]}
  if(name==='filter'){B.vol=[[X,0],[X+L/4,1]];B.filt=[[X,-0.85],[M,0]];A.filt=[[M,0],[E,0.75]];A.vol=[[E-2,1],[E,0]];A.low=[[M,1],[M,0]];B.low=[[M,0],[M,1]]}
  if(name==='double'){A.low=[[X,1],[X,0]];B.mid=[[X,0.75],[E-4,0.75],[E,1]];A.vol=[[E-4,1],[E,0]]}
  if(name==='chops'){
    const ch=[L/4,L/4,L/8,L/8,L/16,L/16,L/8];let t=X,on=1;
    A.vol=[[X,1],[X,0]];B.vol=[[X,0],[X,1]];
    for(let k=0;k<ch.length-1;k++){t+=ch[k];const a=on?1:0,b=on?0:1;A.vol.push([t,1-a],[t,a]);B.vol.push([t,1-b],[t,b]);on=1-on}
    if(on===0){}
  }
  if(name==='echo'){A.echo=[[E-3,0],[E-1,0.9]];A.vol=[[E-1,1],[E-1,0]];B.vol=[[E,0],[E,1]]}
  selPt=null;showSel();if(!quiet)changed();
}

// ---------- settings ----------
function syncUI(){
  const opts=[...LIB.values()].filter(r=>r.status==='ready').sort((a,b)=>a.name.localeCompare(b.name));
  [0,1].forEach(i=>{const el=$('#d'+i),d=S.decks[i];el.querySelector('[data-k=name]').textContent=bufs[i]?d.name:(d.songId&&LIB.has(d.songId)?d.name+' (loading…)':'No song loaded');el.querySelector('[data-k=bpm]').value=d.bpm;el.querySelector('[data-k=inBar]').value=d.inBar;
    const sel=el.querySelector('[data-k=song]');sel.innerHTML='<option value="">'+(opts.length?'Choose a song…':'Add songs below first')+'</option>'+opts.map(r=>`<option value="${r.id}" ${r.id===d.songId?'selected':''}>${esc(r.name)}${r.key?' · '+esc(r.key.camelot):''} · ${r.bpm}</option>`).join('');deckStatus(i)});
  $('#mixBpm').value=S.mixBpm||'';$('#klock').textContent='Key lock: '+(S.keyLock?'on':'off');$('#klock').classList.toggle('on',S.keyLock);$('#lbal').textContent='Loudness balancing: '+(S.loud?'on':'off');$('#lbal').classList.toggle('on',S.loud);
  $('#bIn').value=S.bIn;$('#len').value=S.len;$('#echoT').value=S.echo;tabs();loopList();$('#loopsec').hidden=S.lane!=='loops';
}
[0,1].forEach(i=>{
  const el=$('#d'+i),d=()=>S.decks[i];
  el.querySelector('[data-k=song]').onchange=e=>{if(e.target.value)loadDeck(i,e.target.value)};
  el.querySelector('[data-k=bpm]').onchange=e=>{const v=+e.target.value;if(v>40&&v<300){snap();d().bpm=v;keepGrid(i);prepAll();changed()}else syncUI()};
  el.querySelector('[data-k=inBar]').onchange=e=>{snap();d().inBar=Math.round(+e.target.value)||0;changed()};
  el.onclick=e=>{const a=e.target.closest('[data-a]')?.dataset.a;if(!a)return;snap();const D=d(),beat=60/D.bpm;
    if(a==='half')D.bpm=+(D.bpm/2).toFixed(2);if(a==='dbl')D.bpm=+(D.bpm*2).toFixed(2);
    if(a==='nb-')D.offset-=beat;if(a==='nb+')D.offset+=beat;if(a==='nf-')D.offset-=0.01;if(a==='nf+')D.offset+=0.01;
    keepGrid(i);if(a==='half'||a==='dbl')prepAll();syncUI();changed()};
});
function keepGrid(i){const d=S.decks[i],r=LIB.get(d.songId);if(!r)return;r.bpm=d.bpm;r.offset=d.offset;if(!r.demo)dbPut('songs',r);renderLib()}
$('#bIn').onchange=e=>{snap();S.bIn=Math.round(+e.target.value)||0;changed()};
$('#len').onchange=e=>{const v=Math.max(1,Math.round(+e.target.value)||16);snap();S.len=v;changed()};
$('#echoT').onchange=e=>{S.echo=+e.target.value;changed()};
document.querySelectorAll('[data-n]').forEach(b=>b.onclick=()=>{snap();const dv=+b.dataset.n;S.bIn+=dv;
  for(const k of KEYS)S.decks.forEach(d=>d.lanes[k].forEach(p=>{if(p[0]>=S.bIn-dv-1e-9)p[0]+=dv}));S.decks[1].loops.forEach(l=>l.at+=dv);changed()});
$('#snap').onchange=()=>{};
let rt=0;
function changed(){syncUI();save();dirty=true;draw();if(live){clearTimeout(rt);rt=setTimeout(restart,120)}}

// ---------- export ----------
let dl=null;
async function render(from,to){
  const sr=44100,dur=(to-from)*spb()+2.5,oc=new OfflineAudioContext(2,Math.ceil(dur*sr),sr);
  const g=graph(oc,true);schedule(oc,g,from,to,0);return oc.startRendering();
}
const wait=()=>new Promise(r=>setTimeout(r,0));
async function mp3(buf,prog){
  if(!window.lamejs)throw new Error('MP3 encoder did not load');
  const enc=new lamejs.Mp3Encoder(2,buf.sampleRate,256),L=buf.getChannelData(0),R=buf.getChannelData(1),n=buf.length,blk=1152,parts=[];
  const toI=(a,s,e)=>{const o=new Int16Array(e-s);for(let i=s;i<e;i++){const v=Math.max(-1,Math.min(1,a[i]));o[i-s]=v<0?v*32768:v*32767}return o};
  for(let i=0;i<n;i+=blk*40){
    for(let j=i;j<Math.min(n,i+blk*40);j+=blk){const e=Math.min(n,j+blk),m=enc.encodeBuffer(toI(L,j,e),toI(R,j,e));if(m.length)parts.push(new Uint8Array(m))}
    prog(0.4+0.6*i/n);await wait();
  }
  const f=enc.flush();if(f.length)parts.push(new Uint8Array(f));
  return new Blob(parts,{type:'audio/mpeg'});
}
async function exportMix(full){
  if(!bufs[0])return toast('Load deck A first.');
  stop();const bar=$('#prog'),msg=$('#exMsg');
  for(let w=0;w<600&&sp.some(x=>x!=null);w++){msg.textContent='Waiting for key lock to finish…';await new Promise(r=>setTimeout(r,200))}const prog=v=>bar.style.width=(v*100).toFixed(1)+'%';
  let from,to;
  if(full){from=0;const ends=[0,1].map(i=>{const s=segs(i);return s.length?s[s.length-1].t1:0});to=bufs[1]?Math.max(ends[1],S.bIn+S.len):ends[0]}
  else{from=Math.max(0,S.bIn-16);to=S.bIn+S.len+16}
  $('#exT').disabled=$('#exF').disabled=true;msg.textContent='Rendering '+Math.round(to-from)+' bars…';prog(0.05);
  try{
    const out=await render(from,to);prog(0.4);msg.textContent='Encoding MP3…';
    const blob=await mp3(out,prog);prog(1);
    const name=(full?'mix':'transition')+'-'+(S.decks[0].name||'A').slice(0,30)+'-'+(S.decks[1].name||'B').slice(0,30)+'.mp3';
    const url=URL.createObjectURL(blob);
    const res=$('#exRes');res.innerHTML='';const au=document.createElement('audio');au.controls=true;au.src=url;res.append(au);
    const row=document.createElement('div');row.className='chips';row.style.marginTop='10px';
    const sv=document.createElement('button');sv.className='pri';sv.textContent='Save MP3';
    sv.onclick=async()=>{try{if(!dl)throw{code:'unavailable'};await dl.save({filename:name.replace(/[^\w\-. ()]/g,'_'),data:blob});toast('Saved.')}catch(e){if(e&&e.code==='declined')return;const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove()}};
    row.append(sv);res.append(row);
    msg.textContent=`Done: ${(out.duration/60).toFixed(1)} min, ${(blob.size/1048576).toFixed(1)} MB. Listen here or save it.`;
  }catch(e){msg.textContent='Export failed: '+(e.message||e)}
  $('#exT').disabled=$('#exF').disabled=false;
}
$('#exT').onclick=()=>exportMix(false);$('#exF').onclick=()=>exportMix(true);
(async()=>{try{if(window.claude&&claude.use)dl=await claude.use('downloads')}catch(e){}})();

// ---------- Spotify playlists ----------
const SP={cid:'',tok:null,me:null,pls:[],cur:null,tracks:[],missing:false};
try{SP.cid=localStorage.getItem('sp_cid')||'';SP.tok=JSON.parse(localStorage.getItem('sp_tok')||'null')}catch(e){}
const framed=(()=>{try{return window.top!==window}catch(e){return true}})();
const canSp=()=>!framed&&(location.protocol==='https:'||location.hostname==='127.0.0.1');
const redirect=()=>location.origin+location.pathname;
const b64u=buf=>btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function spLogin(){
  if(!SP.cid)return toast('Paste your Spotify Client ID first.');
  const v=b64u(crypto.getRandomValues(new Uint8Array(48))),st=b64u(crypto.getRandomValues(new Uint8Array(12)));
  sessionStorage.setItem('sp_v',v);sessionStorage.setItem('sp_st',st);
  const ch=b64u(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)));
  location.href='https://accounts.spotify.com/authorize?'+new URLSearchParams({response_type:'code',client_id:SP.cid,scope:'playlist-read-private playlist-read-collaborative',redirect_uri:redirect(),code_challenge_method:'S256',code_challenge:ch,state:st});
}
function setTok(j){SP.tok={a:j.access_token,r:j.refresh_token||(SP.tok&&SP.tok.r),exp:Date.now()+(j.expires_in||3600)*1000-60000};try{localStorage.setItem('sp_tok',JSON.stringify(SP.tok))}catch(e){}}
async function tokenCall(body){const r=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:SP.cid,...body})});return r.json()}
async function spCallback(){
  const q=new URLSearchParams(location.search);if(!q.get('code')&&!q.get('error'))return;
  history.replaceState(null,'',location.pathname+location.hash);
  if(q.get('error'))return toast('Spotify sign-in was cancelled.');
  if(q.get('state')!==sessionStorage.getItem('sp_st'))return toast('Spotify sign-in did not match. Please try again.');
  const j=await tokenCall({grant_type:'authorization_code',code:q.get('code'),redirect_uri:redirect(),code_verifier:sessionStorage.getItem('sp_v')||''});
  if(!j.access_token)return toast('Spotify sign-in failed: '+(j.error_description||j.error||'unknown error'));
  setTok(j);spLoad();
}
async function spRefresh(){const j=await tokenCall({grant_type:'refresh_token',refresh_token:SP.tok&&SP.tok.r});if(!j.access_token){spOut();throw new Error('Please connect Spotify again.')}setTok(j)}
function spOut(){SP.tok=null;SP.me=null;SP.pls=[];try{localStorage.removeItem('sp_tok')}catch(e){}spRender()}
async function spGet(url){
  if(!SP.tok)throw new Error('Connect Spotify first.');
  if(Date.now()>SP.tok.exp)await spRefresh();
  let r=await fetch(url,{headers:{Authorization:'Bearer '+SP.tok.a}});
  if(r.status===401){await spRefresh();r=await fetch(url,{headers:{Authorization:'Bearer '+SP.tok.a}})}
  if(r.status===403)throw new Error('Spotify refused this request. Make sure your account is added under Users in your Spotify developer app.');
  if(r.status===429)throw new Error('Spotify says to slow down. Try again in a minute.');
  if(!r.ok)throw new Error('Spotify error '+r.status);
  return r.json();
}
async function spLoad(){
  try{
    SP.me=await spGet('https://api.spotify.com/v1/me');
    const out=[];let url='https://api.spotify.com/v1/me/playlists?limit=50';
    while(url&&out.length<500){const j=await spGet(url);out.push(...(j.items||[]).filter(Boolean));url=j.next}
    SP.pls=out;spRender();
  }catch(e){toast(String(e.message||e));spRender()}
}
async function spOpen(id){
  try{
    $('#plHead').textContent='Loading tracks…';$('#plTracks').innerHTML='';
    const meta=await spGet('https://api.spotify.com/v1/playlists/'+encodeURIComponent(id)+'?fields=id,name,owner(id,display_name)');
    const out=[];let url='https://api.spotify.com/v1/playlists/'+encodeURIComponent(id)+'/items?limit=50';
    while(url&&out.length<2000){const j=await spGet(url);for(const it of j.items||[]){const t=it&&(it.item||it.track);if(!t||t.type==='episode'||!t.name)continue;out.push({name:t.name,artists:(t.artists||[]).map(a=>a.name),ms:t.duration_ms||0,url:t.external_urls&&t.external_urls.spotify||''})}url=j.next}
    if(!out.length&&SP.me&&meta.owner&&meta.owner.id!==SP.me.id)throw new Error('Spotify only shares the tracks of playlists you created yourself.');
    SP.cur=meta;SP.tracks=out;await dbPut('kv',{meta,tracks:out,t:Date.now()},'pl:last');plRender();
  }catch(e){$('#plHead').textContent='';toast(String(e.message||e))}
}
const norm=s=>String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/\((feat|ft|with)[^)]*\)|\[[^\]]*\]| - (original|extended) mix/g,'').replace(/[^a-z0-9]+/g,' ').trim();
function owned(t){const tn=norm(t.name.replace(/ - .*$/,''));if(!tn)return false;for(const r of LIB.values()){if(r.demo)continue;const n=norm(r.name);if(n.includes(tn)&&(t.artists.length===0||t.artists.some(a=>n.includes(norm(a)))||n===tn))return true}return false}
function plRender(){
  const ts=SP.tracks;if(!SP.cur){$('#plHead').innerHTML='';$('#plTracks').innerHTML='';return}
  const own=ts.map(owned),have=own.filter(Boolean).length;
  $('#plHead').innerHTML=`<b>${esc(SP.cur.name)}</b><span class="hint" style="margin:0">You have ${have} of ${ts.length} songs</span><button class="sm ${SP.missing?'on':''}" id="plMiss">Missing only</button>`;
  $('#plTracks').innerHTML=ts.map((t,k)=>{if(SP.missing&&own[k])return'';const q=encodeURIComponent(t.artists.join(' ')+' '+t.name),qf=encodeURIComponent(t.artists[0]+' '+t.name+' free download');
    return `<div class="trk ${own[k]?'own':''}"><div><b>${esc(t.name)}</b> <span class="hint">${esc(t.artists.join(', '))}${t.ms?' · '+fmtT(t.ms/1000):''}</span> ${own[k]?'<span class="tag">✓ in your songs</span>':''}</div>${own[k]?'':`<div class="links"><a href="https://www.beatport.com/search?q=${q}" target="_blank" rel="noopener">Beatport</a><a href="https://bandcamp.com/search?q=${q}" target="_blank" rel="noopener">Bandcamp</a><a href="https://soundcloud.com/search?q=${q}" target="_blank" rel="noopener">SoundCloud</a><a href="https://soundcloud.com/search?q=${qf}" target="_blank" rel="noopener">Free download?</a></div>`}</div>`}).join('');
}
$('#plsec').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.id==='plMiss'){SP.missing=!SP.missing;plRender()}
  if(b.id==='spIn'){SP.cid=($('#spCid').value||'').trim();try{localStorage.setItem('sp_cid',SP.cid)}catch(e){}spLogin()}
  if(b.id==='spOut')spOut();
  if(b.id==='spGo'){const m=($('#spUrl').value||'').match(/playlist[/:]([A-Za-z0-9]{10,})/);if(!m)return toast('Paste a Spotify playlist link.');spOpen(m[1])}
  if(b.dataset.pl)spOpen(b.dataset.pl);
});
function spRender(){
  const box=$('#spBox');
  if(!canSp()){box.innerHTML='<p class="note">Spotify sign-in needs Mix Lab to run from its own web address. It turns on once the app is hosted on GitHub Pages. Everything else works here.</p>';$('#plList').innerHTML='';return}
  if(!SP.tok){box.innerHTML=`<p class="hint" style="margin-top:0">Connect once with the Client ID from your Spotify developer app. Spotify only shares the tracks of playlists you created yourself.</p><div class="row"><input type="text" id="spCid" placeholder="Spotify Client ID" value="${esc(SP.cid)}" aria-label="Spotify Client ID"><button class="pri" id="spIn">Connect Spotify</button></div><p class="hint">Redirect URI to paste into your Spotify app: <code>${esc(redirect())}</code></p>`;$('#plList').innerHTML='';return}
  box.innerHTML=`<div class="row"><span>Connected${SP.me?' as <b>'+esc(SP.me.display_name||SP.me.id)+'</b>':''}</span><button class="sm" id="spOut">Disconnect</button></div><div class="row"><input type="text" id="spUrl" placeholder="Or paste a playlist link" aria-label="Playlist link"><button class="sm" id="spGo">Open</button></div>`;
  const mine=SP.pls.filter(p=>!SP.me||!p.owner||p.owner.id===SP.me.id);
  $('#plList').innerHTML=mine.map(p=>`<button class="sm" data-pl="${esc(p.id)}">${esc(p.name)}</button>`).join('')||(SP.me?'<p class="hint">No playlists of your own found.</p>':'');
}
(async()=>{spRender();if(canSp()){await spCallback();if(SP.tok)spLoad()}const last=await new Promise(r=>setTimeout(async()=>r(await dbGet('kv','pl:last')),300));if(last&&!SP.cur){SP.cur=last.meta;SP.tracks=last.tracks;plRender()}})();

// ---------- misc ----------
let tt=0;function toast(m){const el=$('#exMsg');const s=$('#sel');s.textContent=m;clearTimeout(tt);tt=setTimeout(()=>showSel(),3500)}
document.addEventListener('keydown',e=>{if(e.target.matches('input,select'))return;if(e.code==='Space'){e.preventDefault();play()}if((e.metaKey||e.ctrlKey)&&e.key==='z'){e.preventDefault();(e.shiftKey?$('#redo'):$('#undo')).click()}if((e.key==='Delete'||e.key==='Backspace')&&selPt){snap();delPt(selDeck,selPt)}});
window.__mix={S:()=>S,bufs,segs,preset,render,exportMix,demo,LIB,SC,eff,addFiles,trim};
syncUI();showSel();
if(!S.decks[0].lanes.vol.length&&!S.decks[1].lanes.vol.length)preset('bass',true);
resize();loadLib();msUI();
}
