{
'use strict';
const $=s=>document.querySelector(s);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtT=s=>{s=Math.max(0,s);return Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0')};
const fmtB=v=>v>=1?String(v):v===0.5?'½':v===0.25?'¼':v===0.125?'⅛':String(v);
const LN={vol:{n:'Volume',d:1,lo:0,hi:1,c:'#38c6ff'},low:{n:'Bass',d:1,lo:0,hi:1,c:'#ffd166'},mid:{n:'Mids',d:1,lo:0,hi:1,c:'#f4a261'},high:{n:'Highs',d:1,lo:0,hi:1,c:'#e9c46a'},filt:{n:'Filter',d:0,lo:-1,hi:1,c:'#f15bb5'},echo:{n:'Echo',d:0,lo:0,hi:1,c:'#9b7bff'},verb:{n:'Reverb',d:0,lo:0,hi:1,c:'#2ee6c5'}};
const KEYS=Object.keys(LN);
// section colours are hidden for now (tapped by accident); detection still feeds Auto mix, drops and Jump to drop
const SHOWSEC=false;
// auto features that lean on drop/section detection are switched off for now (Deniz: focus on custom transitions); set to true to bring them back
const AUTO=false;document.documentElement.classList.toggle('noauto',!AUTO);
const COLS=['#38c6ff','#ff8a3d','#b388ff'];
const emptyLanes=()=>Object.fromEntries(KEYS.map(k=>[k,[]]));
const uid=()=>'u'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);

// ---------- state ----------
let S={v:2,songs:[],mixBpm:0,keyLock:true,loud:true,echo:0.75,view:'arrange',sel:[],pair:0,lane:'vol',play:0,va:0,vb:32,loop:false,fine:false,follow:false,openRow:null,ova:null,ovb:null,asel:null,savedAt:0};
function fixSongs(o){(o.songs||[]).forEach(s=>{if(!s.tr)s.tr={vol:'custom',eq:'custom',filt:'custom',fx:'custom',loop:'custom'};if(!('end' in s))s.end=null});return o}
function migrate(j){
  if(!j)return null;if(j.v===2)return fixSongs(j);
  if(!j.decks)return null;
  const o={v:2,songs:[],mixBpm:j.mixBpm||0,keyLock:j.keyLock!==false,loud:j.loud!==false,echo:j.echo||0.75,view:'arrange',sel:[],pair:0,lane:j.lane&&j.lane!=='loops'?j.lane:'vol',play:0,va:0,vb:32,loop:false,savedAt:j.savedAt||0};
  j.decks.forEach((d,i)=>{if(!d.songId)return;const off=i?j.bIn:0;const L=emptyLanes();for(const k of KEYS)L[k]=(d.lanes[k]||[]).map(p=>[p[0]-off,p[1]]);
    o.songs.push({uid:uid(),songId:d.songId,name:d.name,bpm:d.bpm,offset:d.offset,inBar:d.inBar||0,entry:i?j.bIn:0,tlen:j.len||16,lanes:L,loops:(d.loops||[]).map(l=>({at:l.at-off,pat:l.pat,after:l.after})),mute:false,solo:false,vers:[],vcur:-1})});
  return fixSongs(o);
}
try{const j=migrate(JSON.parse(localStorage.getItem('mixlab1')||'null'));if(j)S=Object.assign(S,j)}catch(e){}
let hist=[],fut=[];
const snap=()=>{hist.push(JSON.stringify(S));if(hist.length>200)hist.shift();fut=[]};
function restore(str){const v={va:S.va,vb:S.vb,play:S.play,view:S.view};S=Object.assign(migrate(JSON.parse(str))||S,v);fixSel();renderAll();changed()}
$('#undo').onclick=()=>{if(!hist.length)return;fut.push(JSON.stringify(S));restore(hist.pop())};
$('#redo').onclick=()=>{if(!fut.length)return;hist.push(JSON.stringify(S));restore(fut.pop())};

// ---------- storage ----------
let DB=null;
function idb(){return new Promise(res=>{try{const r=indexedDB.open('mixlab',1);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('songs',{keyPath:'id'});d.createObjectStore('files');d.createObjectStore('kv')};r.onsuccess=()=>res(r.result);r.onerror=()=>res(null);r.onblocked=()=>res(null)}catch(e){res(null)}})}
function tx(st,mode,fn){return new Promise(res=>{if(!DB)return res(null);try{const t=DB.transaction(st,mode),r=fn(t.objectStore(st));t.oncomplete=()=>res(r&&r.result!==undefined?r.result:null);t.onerror=t.onabort=()=>res(null)}catch(e){res(null)}})}
const dbPut=(st,v,k)=>tx(st,'readwrite',o=>k===undefined?o.put(v):o.put(v,k));
const dbGet=(st,k)=>tx(st,'readonly',o=>o.get(k));
const dbAll=st=>tx(st,'readonly',o=>o.getAll());
const dbDel=(st,k)=>tx(st,'readwrite',o=>o.delete(k));
let svT=0,lastSnap=0;
function save(){S.savedAt=Date.now();if(!S.mixId){S.mixId=uid();S.mixName=S.mixName||'Mix 1'}const j=JSON.stringify(S);try{localStorage.setItem('mixlab1',j)}catch(e){}
  clearTimeout(svT);svT=setTimeout(async()=>{await dbPut('kv',j,'project');await dbPut('kv',j,'mix:'+S.mixId);await mixMeta();
    if(Date.now()-lastSnap>60000){lastSnap=Date.now();const sn=(await dbGet('kv','snaps'))||[];sn.unshift({t:Date.now(),s:j});await dbPut('kv',sn.slice(0,30),'snaps');snapList()}
    $('#saveInfo').textContent='Saved on this device at '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+'.';const sh=$('#saveHead');if(sh)sh.textContent='saved '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})},400)}
// ---------- saved mixes ----------
let MIXES=[];
async function mixMeta(){let m=(await dbGet('kv','mixes'))||[];const i=m.findIndex(x=>x.id===S.mixId);const row={id:S.mixId,name:S.mixName||'Mix',t:Date.now(),n:S.songs.length,kind:S.kind||'mix'};if(S.kind==='lab')Object.assign(row,labRow(S));if(i<0)m.push(row);else m[i]=row;MIXES=m;await dbPut('kv',m,'mixes');mixUI2()}
function mixUI2(){const sel=$('#mixSel');if(!sel)return;sel.innerHTML=(S.kind==='lab'?'<option selected disabled>🧪 Lab open: pick a mix to go back</option>':'')+MIXES.filter(x=>x.kind!=='lab').map(x=>`<option value="${esc(x.id)}" ${x.id===S.mixId?'selected':''}>${esc(x.name)} · ${x.n} song${x.n===1?'':'s'}</option>`).join('');if(document.activeElement!==$('#mixName'))$('#mixName').value=S.mixName||'';$('#mixDel').disabled=MIXES.filter(x=>x.kind!=='lab').length<2||S.kind==='lab';renderLab()}
async function flushMix(){clearTimeout(svT);S.savedAt=Date.now();const j=JSON.stringify(S);await dbPut('kv',j,'project');await dbPut('kv',j,'mix:'+S.mixId);await mixMeta()}
async function loadMix(str,keepView){stop();const j=migrate(JSON.parse(str));const fresh={v:2,songs:[],mixBpm:0,keyLock:true,loud:true,echo:0.75,view:'arrange',sel:[],pair:0,lane:'vol',play:0,va:0,vb:32,loop:false,fine:false,follow:false,openRow:null,ova:null,ovb:null,asel:null,savedAt:0};
  S=Object.assign(fresh,j);if(S.kind!=='lab')try{localStorage.setItem('mixlab_lastmix',S.mixId||'')}catch(e){}S.view='arrange';hist=[];fut=[];fixSel();setView('arrange');renderAll();mixUI();changed();$('#mvol').value=Math.round((S.master??1)*100)}
$('#mixSel').onchange=async e=>{const id=e.target.value;if(id===S.mixId)return;await flushMix();const str=await dbGet('kv','mix:'+id);if(!str)return toast('That mix could not be found.');await loadMix(str);toast('Opened '+S.mixName+'.')};
$('#mixNew').onclick=async()=>{await flushMix();const n=MIXES.filter(x=>x.kind!=='lab').length+1;await loadMix(JSON.stringify({v:2,songs:[],mixId:uid(),mixName:'Mix '+n,master:S.master??1,keyLock:S.keyLock,loud:S.loud}));toast('New empty mix. Add songs from Your songs below.')};
$('#mixDup').onclick=async()=>{await flushMix();const c=JSON.parse(JSON.stringify(S));c.mixId=uid();c.mixName=(S.mixName||'Mix')+' copy';await loadMix(JSON.stringify(c));toast('Made a copy. Changes here leave the original alone.')};
$('#mixName').onchange=e=>{S.mixName=e.target.value.trim()||S.mixName;save()};
// deleting a mix or lab moves it to Recently deleted (kv 'trash', 30 days, 15 items) so it can be brought back
const TRASH_DAYS=30;
async function trashGet(){const t=((await dbGet('kv','trash'))||[]).filter(x=>Date.now()-x.t<TRASH_DAYS*864e5);return t}
async function trashPut(id){const m=MIXES.find(x=>x.id===id);const data=id===S.mixId?JSON.stringify(S):await dbGet('kv','mix:'+id);if(!data)return;const t=await trashGet();t.unshift({id,name:m?.name||'Mix',kind:m?.kind||'mix',n:m?.n||0,t:Date.now(),data});await dbPut('kv',t.slice(0,15),'trash');trashUI()}
async function trashUI(){const t=await trashGet(),b=$('#trashBtn');if(!b)return;b.hidden=!t.length;b.textContent='↩ Recently deleted ('+t.length+')'}
async function trashRestore(id){const t=await trashGet(),x=t.find(y=>y.id===id);if(!x)return;await flushMix();
  let d=JSON.parse(x.data);if(MIXES.some(m=>m.id===id)){d.mixId=uid();}const nid=d.mixId||id;d.mixId=nid;await dbPut('kv',JSON.stringify(d),'mix:'+nid);
  MIXES.push(Object.assign({id:nid,name:d.mixName||x.name,t:Date.now(),n:(d.songs||[]).length,kind:d.kind||'mix'},d.kind==='lab'?labRow(d):{}));await dbPut('kv',MIXES,'mixes');
  await dbPut('kv',t.filter(y=>y.id!==id),'trash');await loadMix(JSON.stringify(d));$('#trashBox').hidden=true;$('#mixDelBox').hidden=true;trashUI();if(typeof renderLab==='function')renderLab();toast('Brought back '+(d.mixName||x.name)+'.')}
$('#trashBtn').onclick=async()=>{const el=$('#trashBox');if(!el.hidden){el.hidden=true;return}const t=await trashGet();
  el.innerHTML='<div class="t"><b>Recently deleted</b> <span class="hint" style="margin:0">kept for '+TRASH_DAYS+' days</span></div>'+t.map(x=>'<div class="item" style="flex-basis:100%"><div class="t"><div>'+esc(x.name)+(x.kind==='lab'?' (lab)':'')+'</div><div class="m">'+x.n+' song'+(x.n===1?'':'s')+' · deleted '+new Date(x.t).toLocaleString([],{weekday:'short',hour:'2-digit',minute:'2-digit'})+'</div></div><button class="sm pri" data-trest="'+esc(x.id)+'">Bring back</button></div>').join('')+'<button class="sm" data-tclose="1">Close</button>';el.hidden=false};
$('#trashBox').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.trest)trashRestore(b.dataset.trest);if(b.dataset.tclose)$('#trashBox').hidden=true};
$('#mixDel').onclick=()=>{const el=$('#mixDelBox');if(S.kind==='lab')return toast('Delete labs from the Transition Lab list.');
  if(MIXES.filter(x=>x.kind!=='lab').length<2){el.innerHTML='<div class="t">This is your only mix, so it can\'t be deleted. Make a new mix first if you want to start over.</div><button class="sm" data-dno="1">OK</button>';el.hidden=false;return}
  el.innerHTML='<div class="t">Delete <b>'+esc(S.mixName||'this mix')+'</b> ('+S.songs.length+' song'+(S.songs.length===1?'':'s')+')? It goes to Recently deleted, where you can bring it back for '+TRASH_DAYS+' days. Your song files are not touched.</div><button class="sm" data-dno="1">Keep it</button><button class="sm danger" data-dyes="1">Delete it</button>';el.hidden=false};
$('#mixDelBox').onclick=async e=>{const b=e.target.closest('button');if(!b)return;const el=$('#mixDelBox');
  if(b.dataset.dno){el.hidden=true;return}
  if(b.dataset.dundo){trashRestore(b.dataset.dundo);return}
  if(b.dataset.dyes){const gone=S.mixId,name=S.mixName;clearTimeout(svT);await trashPut(gone);MIXES=MIXES.filter(x=>x.id!==gone);await dbPut('kv',MIXES,'mixes');await dbDel('kv','mix:'+gone);
    const nx=MIXES.find(x=>x.kind!=='lab');const str=await dbGet('kv','mix:'+nx.id);await loadMix(str);
    el.innerHTML='<div class="t">Deleted <b>'+esc(name)+'</b>. It\'s in Recently deleted for '+TRASH_DAYS+' days.</div><button class="sm pri" data-dundo="'+esc(gone)+'">Undo</button><button class="sm" data-dno="1">Close</button>';el.hidden=false}};
async function snapList(){const sn=(await dbGet('kv','snaps'))||[];$('#snaps').innerHTML=sn.length?sn.map((x,k)=>`<option value="${k}">${new Date(x.t).toLocaleString([],{weekday:'short',hour:'2-digit',minute:'2-digit'})}</option>`).join(''):'<option>No earlier versions yet</option>';$('#snapGo').disabled=!sn.length}
$('#snapGo').onclick=async()=>{const sn=(await dbGet('kv','snaps'))||[];const x=sn[+$('#snaps').value];if(!x)return;snap();restore(x.s);toast('Restored the version from '+new Date(x.t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+'.')};

// ---------- timing & layout ----------
const mBpm=()=>S.mixBpm||(S.songs[0]&&S.songs[0].bpm)||174;
const spb=()=>240/mBpm();
const sBar=k=>240/S.songs[k].bpm;
function starts(){const o=[];let t=0;S.songs.forEach((s,k)=>{if(k)t+=s.entry;o.push(t)});return o}
const start=k=>starts()[k];
const recOf=k=>LIB.get(S.songs[k]&&S.songs[k].songId);
const songBars=k=>{const r=recOf(k),s=S.songs[k];return r&&r.dur?(r.dur-s.offset)/sBar(k):0};
function parsePat(p){return String(p).trim().split(/[\s,]+/).map(t=>{const m=t.split('/');return m.length==2?(+m[0])/(+m[1]):+t}).filter(x=>x>0&&x<=64)}
function segs(k,st){
  const s=S.songs[k];if(!s||!recOf(k)||recOf(k).status!=='ready')return[];
  st=st??start(k);const out=[];let t=0,sb=s.inBar;
  const loops=s.loops.filter(l=>l.at>=0).sort((x,y)=>x.at-y.at);
  for(const l of loops){if(l.at<t)continue;if(l.at>t){out.push({t0:st+t,t1:st+l.at,sb});sb+=l.at-t;t=l.at}
    // after the loop the song either carries on from the end of the last pass, or jumps ahead to where it would be without the loop
    let last=0,tot=0;for(const len of parsePat(l.pat)){out.push({t0:st+t,t1:st+t+len,sb,loop:len});t+=len;last=len;tot+=len}sb+=l.after==='jump'?tot:last}
  const rest=songBars(k)-sb;if(rest>0)out.push({t0:st+t,t1:st+t+rest,sb});
  if(s.end!=null&&s.end>0){const lim=st+s.end,o2=[];for(const g of out){if(g.t0>=lim)break;o2.push(g.t1>lim?Object.assign({},g,{t1:lim}):g)}return o2}
  return out;
}
const songEnd=k=>{const g=segs(k);return g.length?g[g.length-1].t1:start(k)};
const mixEnd=()=>S.songs.reduce((m,s,k)=>Math.max(m,songEnd(k)),0);
function songBarAt(sg,t){for(const s of sg)if(t>=s.t0&&t<s.t1)return s.sb+(t-s.t0);return null}
// curve shapes: a point's 3rd value shapes the line coming into it ('s' smooth, 'in' slow start, 'out' fast start)
const EASE={s:f=>f*f*(3-2*f),in:f=>f*f*f,out:f=>1-Math.pow(1-f,3)};
function lv(p,d,t){if(!p.length)return d;if(t<p[0][0])return p[0][1];for(let k=1;k<p.length;k++){const[x1,y1,c]=p[k];if(t<x1){const[x0,y0]=p[k-1];let f=(t-x0)/(x1-x0);if(c&&EASE[c])f=EASE[c](f);return y0+(y1-y0)*f}}return p[p.length-1][1]}
// the drawn path of a lane: straight segments stay two points, curved ones are sampled
function lanePath(p){const o=[];p.forEach((q,k)=>{if(k&&q[2]&&EASE[q[2]]){const[x0,y0]=p[k-1];for(let j=1;j<16;j++){const f=j/16;o.push([x0+(q[0]-x0)*f,y0+(q[1]-y0)*EASE[q[2]](f)])}}o.push([q[0],q[1]])});return o}

// ---------- audio engine ----------
const eqdb=v=>v>=0.999?0:-40*Math.pow(1-Math.max(0,v),1.3);
const MAPS={vol:[['vol','gain',v=>v*v]],low:[['low','gain',v=>isoG(v)]],mid:[['mid','gain',v=>isoG(v)]],high:[['high','gain',v=>isoG(v)]],
 filt:[['lp','frequency',v=>v<0?20000*Math.pow(0.004,-v):20000],['hp','frequency',v=>v>0?20*Math.pow(300,v):10]],
 echo:[['es','gain',v=>v*0.8]],verb:[['rs','gain',v=>v*0.9]]};
function schedLane(param,p,d,map,off,from,to,t0){
  // p: points relative to song start; off: song start (timeline bars)
  const at=b=>t0+(b-from)*spb();
  param.cancelScheduledValues(0);param.setValueAtTime(map(lv(p,d,from-off)),t0);
  let prev=from;
  for(let k=0;k<p.length;k++){
    // a ramp that ends after `to` is still scheduled up to its end point; stopping before it held the old value for the rest
    // of the window, so in 32-bar export chunks a slow filter/volume ramp froze and then jumped at the next chunk
    const x=p[k][0]+off,y=p[k][1];if(x<=from)continue;if(prev>to)break;
    if(k>0&&p[k-1][0]+off===x&&x>from){param.setValueAtTime(map(y),at(x));prev=x;continue}
    const n=Math.max(1,Math.min(256,Math.ceil((x-prev)*16)));
    for(let j=1;j<=n;j++){const b=prev+(x-prev)*j/n;param.linearRampToValueAtTime(map(j===n?y:lv(p,d,b-off)),at(b))}
    prev=x;
  }
}
function makeIR(ctx){const sr=ctx.sampleRate,n=Math.floor(sr*2.4),b=ctx.createBuffer(2,n,sr);for(let c=0;c<2;c++){const a=b.getChannelData(c);for(let i=0;i<n;i++)a[i]=(Math.random()*2-1)*Math.pow(1-i/n,3)}return b}
function graph(ctx,offline){
  const master=ctx.createGain();master.gain.value=offline?EXPORT_GAIN:0.85*Math.pow(S.master??1,2); // exports always use the same level (about -14 LUFS per song); the slider is for listening only
  const comp=ctx.createDynamicsCompressor();comp.threshold.value=-10;comp.knee.value=10;comp.ratio.value=2;comp.attack.value=0.01;comp.release.value=0.25;// gentle glue only: a hard compressor flattened the drums
  if(S.bassMono){// bass mono: below ~150 Hz both channels are summed so two basslines don't smear across the stereo field
    const xo=(t)=>{const a=ctx.createBiquadFilter(),b=ctx.createBiquadFilter();a.type=b.type=t;a.frequency.value=b.frequency.value=150;a.Q.value=b.Q.value=-3.0103;// Web Audio takes lowpass/highpass Q in dB: -3 dB = Butterworth, so the two halves sum flat
    a.connect(b);return[a,b]};
    const[l1,l2]=xo('lowpass'),[h1,h2]=xo('highpass'),mono=ctx.createGain();mono.channelCount=1;mono.channelCountMode='explicit';mono.channelInterpretation='speakers';
    master.connect(l1);l2.connect(mono);mono.connect(comp);master.connect(h1);h2.connect(comp)}else master.connect(comp);
  // a fast limiter after the glue compressor keeps peaks under 0 dB (the compressor alone let transients through)
  // live: a fast compressor keeps peaks under 0 dB. Exports skip it: renderRange runs a clean look-ahead limiter on the rendered audio instead
  if(offline)comp.connect(ctx.destination);else{const lim=ctx.createDynamicsCompressor();lim.threshold.value=-2;lim.knee.value=0;lim.ratio.value=20;lim.attack.value=0.001;lim.release.value=0.08;comp.connect(lim);lim.connect(ctx.destination)}
  // echo: stereo ping-pong, band-limited like a tape echo so repeats get darker and thinner instead of ringing harshly
  const echoIn=ctx.createGain(),dt=S.echo*60/mBpm(),dL=ctx.createDelay(4),dR=ctx.createDelay(4);dL.delayTime.value=dt;dR.delayTime.value=dt;
  const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=250;const lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=3800;lp.Q.value=0.5;
  const fb=ctx.createGain();fb.gain.value=0.42;const mg=ctx.createChannelMerger(2),eOut=ctx.createGain();eOut.gain.value=0.8;
  echoIn.connect(hp);hp.connect(lp);lp.connect(dL);dL.connect(dR);dR.connect(fb);fb.connect(hp);
  dL.connect(mg,0,0);dR.connect(mg,0,1);mg.connect(eOut);eOut.connect(master);
  const verbIn=ctx.createGain(),cv=ctx.createConvolver();cv.buffer=makeIR(ctx);verbIn.connect(cv);cv.connect(master);
  return{ctx,master,echoIn,verbIn,offline,chains:new Map(),done:new Set(),srcs:[]};
}
const XO1=200,XO2=2500;
function isolator(c){const bq=(t,f,q)=>{const b=c.createBiquadFilter();b.type=t;b.frequency.value=f;b.Q.value=q;return b};
  const lr=(t,f)=>{const a=bq(t,f,-3.0103),b=bq(t,f,-3.0103);a.connect(b);return[a,b]}; // Web Audio LP/HP Q is in dB: -3.0103 = Butterworth; two in a row = LR4
  const inp=c.createGain(),out=c.createGain(),gL=c.createGain(),gM=c.createGain(),gH=c.createGain();
  const[l1,l2]=lr('lowpass',XO1),[h1,h2]=lr('highpass',XO1),[m1,m2]=lr('lowpass',XO2),[t1,t2]=lr('highpass',XO2),ap=bq('allpass',XO2,Math.SQRT1_2);
  inp.connect(l1);l2.connect(ap);ap.connect(gL);inp.connect(h1);h2.connect(m1);m2.connect(gM);h2.connect(t1);t2.connect(gH);[gL,gM,gH].forEach(g=>g.connect(out));
  return{inp,out,gL,gM,gH}}
// EQ lane value -> band level: full at the top, a smooth dB curve below, silent at the bottom
const isoG=v=>v>=0.999?1:v<=0.002?0:Math.pow(10,eqdb(v)/20);
function chain(g,k,from,to,t0){
  const s=S.songs[k];if(g.chains.has(s.uid))return g.chains.get(s.uid);
  const c=g.ctx,N={inp:c.createGain()};N.inp.gain.value=trim(k);
  // 3-band isolator EQ like a DJ mixer: the song is split into bass (<200 Hz), mids and highs (>2.5 kHz) with steep
  // Linkwitz-Riley crossovers that sum back flat, and each band has its own level, so a bass kill removes the bass only
  N.iso=isolator(c);N.low=N.iso.gL;N.mid=N.iso.gM;N.high=N.iso.gH;
  N.hp=c.createBiquadFilter();N.hp.type='highpass';N.hp.Q.value=0.9;
  N.lp=c.createBiquadFilter();N.lp.type='lowpass';N.lp.Q.value=0.9;
  N.vol=c.createGain();N.ms=c.createGain();N.ms.gain.value=g.offline?1:(audible(k)?1:0);
  // per-song trim (volume + 3-band EQ), fades, sidechain pump and trance gate
  N.inp.gain.value=trim(k)*Math.pow(10,(s.gainDb||0)/20);
  N.tl=c.createBiquadFilter();N.tl.type='lowshelf';N.tl.frequency.value=180;N.tl.gain.value=s.eqL||0;N.tm=c.createBiquadFilter();N.tm.type='peaking';N.tm.frequency.value=1000;N.tm.Q.value=0.7;N.tm.gain.value=s.eqM||0;N.th=c.createBiquadFilter();N.th.type='highshelf';N.th.frequency.value=3500;N.th.gain.value=s.eqH||0;
  N.fade=c.createGain();N.pump=c.createGain();N.gate=c.createGain();
  N.inp.connect(N.tl);N.tl.connect(N.tm);N.tm.connect(N.th);N.th.connect(N.iso.inp);N.iso.out.connect(N.hp);N.hp.connect(N.lp);N.lp.connect(N.vol);N.vol.connect(N.fade);N.fade.connect(N.pump);N.pump.connect(N.gate);N.gate.connect(N.ms);N.ms.connect(g.master);
  schedExtras(g,N,k,from,to,t0);
  N.es=c.createGain();N.es.gain.value=0;N.ms.connect(N.es);N.es.connect(g.echoIn);
  N.rs=c.createGain();N.rs.gain.value=0;N.ms.connect(N.rs);N.rs.connect(g.verbIn);
  const off=start(k);
  for(const key of KEYS)for(const[node,prm,map]of MAPS[key])schedLane(N[node][prm],s.lanes[key],LN[key].d,map,off,from,to,t0);
  g.chains.set(s.uid,N);return N;
}
// fades (song start/end), sidechain pump on the incoming song and trance gate on the outgoing song inside a transition box
function schedExtras(g,N,k,from,to,t0){const s=S.songs[k],k2=spb(),at=b=>t0+(b-from)*k2,sg=segs(k);if(!sg.length)return;const st=sg[0].t0,en=sg[sg.length-1].t1;
  const ramp=(prm,pts)=>{prm.cancelScheduledValues(0);const v0=lv(pts,1,from);prm.setValueAtTime(v0,t0);let pv=from;for(const[x,y]of pts){if(x<=from)continue;if(pv>to)break;prm.linearRampToValueAtTime(y,at(x));pv=x}};
  const fp=[];if(s.fin>0)fp.push([st,0],[st+s.fin,1]);if(s.fout>0)fp.push([en-s.fout,1],[en,0]);if(fp.length)ramp(N.fade.gain,fp.sort((a,b)=>a[0]-b[0]));
  const beat=0.25,win=(kk)=>{const B=S.songs[kk];return B&&B.tlen>0?[start(kk),start(kk)+B.tlen]:null};
  const pulses=(prm,w,depth,shape)=>{if(!w)return;const a=Math.max(w[0],from),b=Math.min(w[1],to);if(b<=a)return;prm.setValueAtTime(1,at(a));
    for(let x=Math.ceil(a/beat)*beat;x<b;x+=beat){const T=at(x);shape(prm,x,T,depth)}prm.setValueAtTime(1,at(b))};
  const X=s.x2||{};if(k>0&&X.pump)pulses(N.pump.gain,win(k),0.25,(prm,x,T,d)=>{prm.setValueAtTime(1,Math.max(T-0.004,0));prm.linearRampToValueAtTime(d,T);prm.linearRampToValueAtTime(1,T+beat*k2*0.75)});
  insOf(k).forEach(m=>{const nx=S.songs[m];if(!(nx.x2&&nx.x2.gate))return;const pat=[1,0,1,1,0,1,0,1,1,0,1,0,1,1,0,1];    const w=win(m),a=Math.max(w[0],from),b=Math.min(w[1],to);for(let x=Math.ceil(a/(beat/4))*(beat/4);x<b;x+=beat/4){const i=Math.round(x/(beat/4))%16;N.gate.gain.setValueAtTime(pat[i]?1:0.08,at(x))}if(b>a)N.gate.gain.setValueAtTime(1,at(b))})}
// reverse swell: the first bar of the incoming song after the box, reversed, washed in reverb, swelling into the drop
const REVC=new Map();
function schedSwell(g,from,to,t0){const k2=spb(),at=b=>t0+(b-from)*k2;
  g.swdone=g.swdone||new Set();S.songs.forEach((B,k)=>{if(!k||!B.x2||!B.x2.swell||!(B.tlen>0)||g.swdone.has(B.uid))return;const E=start(k)+B.tlen,a=E-1;if(E<=from||a>=to)return;const P=playable(k);if(!P){prep(k);return}g.swdone.add(B.uid);
    const sb=songBarAt(segs(k),E);if(sb==null)return;const o0=P.sec(sb),o1=P.sec(sb+1),key=P.buf.length+'@'+o0.toFixed(3);let rb=REVC.get(key);
    if(!rb){const sr=P.buf.sampleRate,i0=Math.floor(o0*sr),n=Math.max(1,Math.floor((o1-o0)*sr));rb=g.ctx.createBuffer(2,n,sr);for(let c=0;c<2;c++){const src=P.buf.getChannelData(Math.min(c,P.buf.numberOfChannels-1)),d=rb.getChannelData(c);for(let i=0;i<n;i++)d[i]=src[i0+n-1-i]||0}if(REVC.size>8)REVC.clear();REVC.set(key,rb)}
    const src=g.ctx.createBufferSource();src.buffer=rb;src.playbackRate.value=P.rate;const gn=g.ctx.createGain(),wet=g.ctx.createGain();const s0=Math.max(a,from),T0=at(s0),T1=at(E);
    gn.gain.setValueAtTime(0.02,T0);gn.gain.exponentialRampToValueAtTime(1,T1);gn.gain.linearRampToValueAtTime(0,T1+0.03);wet.gain.value=1.6;src.connect(gn);gn.connect(g.master);gn.connect(wet);wet.connect(g.verbIn);
    const now=g.ctx.currentTime,off=(s0-a)*k2*P.rate;src.start(Math.max(T0,now),off+Math.max(0,now-T0)*P.rate);src.stop(T1+0.05);g.srcs.push(src)})}
function schedSong(g,k,from,to,t0,hor){
  // schedule every not-yet-scheduled segment of song k that starts before `hor`
  const P=playable(k);if(!P)return false;
  const s=S.songs[k],sg=segs(k),N=chain(g,k,from,to,t0),k2=spb();
  sg.forEach((x,j)=>{
    const id=s.uid+':'+j;if(g.done.has(id))return;
    const a=Math.max(x.t0,from),e=Math.min(x.t1,to);if(e<=a){if(x.t1<=from)g.done.add(id);return}
    if(a>hor)return;g.done.add(id);
    let off=P.sec(x.sb+(a-x.t0)),when=t0+(a-from)*k2,dur=(e-a)*k2;const r=P.rate;
    if(off<0){const skip=-off/r;when+=skip;dur-=skip;off=0}
    if(dur<=0.004||off>=P.buf.duration)return;
    const src=g.ctx.createBufferSource();src.buffer=P.buf;src.playbackRate.value=r;
    const sgn=g.ctx.createGain(),f=0.003;sgn.gain.setValueAtTime(0,when);sgn.gain.linearRampToValueAtTime(1,when+f);
    if(e<to||!g.offline){sgn.gain.setValueAtTime(1,when+dur-f);sgn.gain.linearRampToValueAtTime(0,when+dur)}
    for(const m of insOf(k)){const nx=S.songs[m];if(!(nx.tr&&nx.tr.fx==='tape'))continue;const E=start(m)+nx.tlen;if(a<=E-1&&e>=E-0.5){const at=b=>t0+(b-from)*k2;src.playbackRate.setValueAtTime(r,Math.max(at(E-1),when));src.playbackRate.linearRampToValueAtTime(r*0.05,at(E))}}
    src.connect(sgn);sgn.connect(N.inp);src.start(Math.max(when,g.ctx.currentTime),off+Math.max(0,g.ctx.currentTime-when)*r,dur*r);g.srcs.push(src);
  });
  return true;
}
// one-off effects that are not lanes: a white-noise riser into the end of a transition box
let NOISE=null;function schedFx(g,from,to,t0){const c=g.ctx,k2=spb();
  S.songs.forEach((B,k)=>{if(!k||!B.tr||B.tr.fx!=='riser'||!(B.tlen>0))return;const E=start(k)+B.tlen,R0=E-Math.min(8,B.tlen);if(E<=from||R0>=to)return;
    if(!NOISE||NOISE.sampleRate!==c.sampleRate){NOISE=c.createBuffer(1,c.sampleRate*2,c.sampleRate);const d=NOISE.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1}
    const at=b=>t0+(b-from)*k2,s0=Math.max(R0,from),src=c.createBufferSource();src.buffer=NOISE;src.loop=true;
    const f=c.createBiquadFilter();f.type='bandpass';f.Q.value=1.2;const gn=c.createGain();
    const fr=b=>300*Math.pow(40,(b-R0)/(E-R0)),gv=b=>0.22*Math.pow((b-R0)/(E-R0),2);
    f.frequency.setValueAtTime(fr(s0),at(s0));f.frequency.exponentialRampToValueAtTime(fr(E),at(E));gn.gain.setValueAtTime(gv(s0),at(s0));gn.gain.linearRampToValueAtTime(gv(E),at(E));gn.gain.linearRampToValueAtTime(0,at(E)+0.05);
    src.connect(f);f.connect(gn);gn.connect(g.master);src.start(Math.max(at(s0),c.currentTime));src.stop(at(E)+0.1);g.srcs.push(src)})}
const overl=(k,a,b)=>{const g=segs(k);return g.length&&g[0].t0<b&&g[g.length-1].t1>a};

// ---------- buffers: decode + key lock, small cache ----------
const PB=new Map(),PEND=new Map();const PB_MAX=5;const RKEEP=new Set(); // buffers an export needs right now: never dropped
const ratio=k=>mBpm()/S.songs[k].bpm;
// pitch P = (key lock ? 1 : tempo ratio) x semitone shift; the buffer is time-stretched by q = r/P and played at rate P, giving tempo r and pitch P
const pitchOf=k=>{const s=S.songs[k];return(S.keyLock?1:ratio(k))*Math.pow(2,(s.semi||0)/12)};
// rendered buffers are final: stretched by q (keeps drum timing) and resampled by P, then played at rate 1
const tpKey=(id,q,P)=>id+'@'+(Math.abs(q-1)>1e-4||Math.abs(P-1)>1e-4?q.toFixed(5)+'x'+P.toFixed(5):'raw');
const pkey=k=>{const s=S.songs[k],r=ratio(k),P=pitchOf(k);return tpKey(s.songId,r/P,P)};
async function renderBuf(raw,q,P,prog){const ch=[0,1].map(c=>(raw.numberOfChannels>c?raw.getChannelData(c):raw.getChannelData(0)).slice());
  const m=await work({type:'render',ch,q,P,sr:raw.sampleRate},ch.map(a=>a.buffer),prog);const nb=ctx().createBuffer(2,m.ch[0].length,raw.sampleRate);nb.copyToChannel(m.ch[0],0);nb.copyToChannel(m.ch[1],1);return nb}
function playable(k){
  const s=S.songs[k],e=PB.get(pkey(k));const r=ratio(k),P=pitchOf(k),q=r/P;
  if(e){e.used=Date.now();return e.lock?{buf:e.buf,sec:x=>(s.offset+x*sBar(k))/r,rate:1}:{buf:e.buf,sec:x=>s.offset+x*sBar(k),rate:r}}
  const raw=s.semi?null:PB.get(s.songId+'@raw');if(raw){raw.used=Date.now();return{buf:raw.buf,sec:x=>s.offset+x*sBar(k),rate:r}}
  return null;
}
function prep(k){
  const s=S.songs[k];if(!s)return Promise.resolve();const key=pkey(k);
  if(PB.has(key))return Promise.resolve();if(PEND.has(key))return PEND.get(key);
  const P=pitchOf(k),r=ratio(k)/P,lock=!key.endsWith('@raw');
  const p=(async()=>{
    try{
      const raw=await decode(s.songId);
      if(!lock){PB.set(key,{buf:raw,lock:false,used:Date.now()})}
      else{
        stat(k,0);
        const nb=await renderBuf(raw,r,P,q=>stat(k,q));
        PB.set(key,{buf:nb,lock:true,used:Date.now()});
      }
      trimCache();
    }catch(e){toast(String(e.message||e))}
    PEND.delete(key);stat(k,null);
  })();
  PEND.set(key,p);return p;
}
function trimCache(){
  const keep=new Set(RKEEP);const pos=livePos();
  S.songs.forEach((s,k)=>{if(overl(k,pos-8,pos+64)||S.sel.includes(s.uid))keep.add(pkey(k))});
  (S.vox||[]).forEach(v=>{if(voxOver(v,pos-8,pos+64))keep.add(voxKey(v))});
  const es=[...PB.entries()].sort((a,b)=>a[1].used-b[1].used);
  while(PB.size>PB_MAX&&es.length){const[k]=es.shift();if(!keep.has(k))PB.delete(k)}
}
const STAT=new Map();function stat(k,q){const s=S.songs[k];if(!s)return;if(q==null)STAT.delete(s.uid);else STAT.set(s.uid,q);rowsStatus()}

// ---------- live playback ----------
let actx=null,live=null,mvT=0;
function ctx(){if(!actx){try{if(navigator.audioSession)navigator.audioSession.type='playback'}catch(e){}actx=new(window.AudioContext||window.webkitAudioContext)();unlockIOS()}return actx}
// iOS mutes Web Audio when the ringer switch is on silent; a looping silent <audio> element moves it to the media channel
let iosEl=null;function unlockIOS(){if(iosEl||!/iP(hone|ad|od)|Macintosh/.test(navigator.userAgent)||!('ontouchend' in document))return;try{const sr=8000,n=sr/2,b=new ArrayBuffer(44+n*2),v=new DataView(b);const w=(o,t)=>{for(let i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i))};w(0,'RIFF');v.setUint32(4,36+n*2,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,n*2,true);
  iosEl=new Audio(URL.createObjectURL(new Blob([b],{type:'audio/wav'})));iosEl.loop=true;iosEl.setAttribute('playsinline','');iosEl.play().catch(()=>{})}catch(e){}}
const audible=k=>{const so=S.songs.some(s=>s.solo);const s=S.songs[k];return so?!!s.solo:!s.mute};
function loopWin(){if(S.view!=='trans'||!S.loop)return null;const w=trWin();return w?[w[0]-4,w[1]+4]:null}
// pTok cancels a start that is still loading; LIVEG holds every live graph so Stop can always silence all of them
let pTok=0,loading=false;const LIVEG=new Set();
async function play(){
  if(live)return stop();
  if(loading){stop();return}
  if(!S.songs.length)return toast('Add songs to the mix first.');
  const c=ctx();c.resume();const from=S.play;const lw=loopWin();const tok=++pTok;
  const need=S.songs.map((s,k)=>k).filter(k=>overl(k,from,from+8));
  const vneed=(S.vox||[]).filter(v=>voxOver(v,from,from+16)&&!playV(v));if(vneed.length){loading=true;$('#play').textContent='Loading…';await Promise.all(vneed.map(prepV));loading=false;if(tok!==pTok)return}
  if(need.some(k=>!playable(k))){loading=true;$('#play').textContent='Loading…';await Promise.all(need.map(prep));loading=false;if(tok!==pTok)return}
  if(live)stop(true);
  const g=graph(c,false),t0=c.currentTime+0.1,to=lw?lw[1]:from+100000;LIVEG.add(g);
  live={g,t0,from,to,lw};schedFx(g,from,to,t0);schedSwell(g,from,to,t0);
  tickSched();live.timer=setInterval(tickSched,150);
  $('#play').textContent='■ Stop';tick();
}
function tickSched(){
  if(!live)return;const pos=livePos(),hor=pos+Math.max(2,6/spb());schedVox(live.g,live.from,live.to,live.t0,pos,hor);schedSwell(live.g,live.from,live.to,live.t0);
  S.songs.forEach((s,k)=>{if(overl(k,live.from,live.to)&&overl(k,pos-1,hor+1)){if(!schedSong(live.g,k,live.from,live.to,live.t0,hor))prep(k)}
    else if(overl(k,pos,pos+48))prep(k)});
  // songs that have finished: unplug their effect chain so the audio thread stops processing it (long mixes got slower and slower)
  if(!live.lw){const g=live.g;S.songs.forEach((s,k)=>{const N=g.chains.get(s.uid);if(!N||N.off)return;const sg=segs(k);if(sg.length&&sg[sg.length-1].t1<pos-2){N.off=true;try{N.ms.disconnect();N.inp.disconnect()}catch(e){}}})}
  if(live.lw&&pos>=live.lw[1]){const lw=live.lw;stop(true);if(AB)abSwap();S.play=lw[0];play()}
  else if(tour&&pos>=tour.list[tour.i][1]){tour.i++;if(tour.i>=tour.list.length){stop();toast('That was every transition.')}else{stop(true);S.play=tour.list[tour.i][0];toast('Transition '+(tour.i+1)+' of '+tour.list.length);play()}}
}
let tour=null;
function killG(g){g.srcs.forEach(s=>{try{s.stop()}catch(e){}});g.srcs.length=0;const m=g.master;setTimeout(()=>{try{m.disconnect()}catch(e){}},60);LIVEG.delete(g)}
function stop(keep){pTok++;if(loading){loading=false;$('#play').textContent='▶ Play'}
  if(!keep&&tour){tour=null;$('#playAll').textContent='▶ Play all transitions';$('#tourPrev').hidden=$('#tourNext').hidden=true}
  if(!live){LIVEG.forEach(killG);return}clearInterval(live.timer);if(!keep)S.play=livePos();const g=live.g;live=null;killG(g);LIVEG.forEach(killG);$('#play').textContent='▶ Play';draw();drawOv()}
const livePos=()=>live?live.from+Math.max(0,actx.currentTime-live.t0)/spb():S.play;
function restart(){if(!live)return;const p=livePos();stop(true);S.play=p;play()}
function tick(){if(!live)return;const p=livePos();
  if(S.view==='trans'&&S.fine&&(p>S.vb-0.1*(S.vb-S.va)||p<S.va)){const w=S.vb-S.va;S.va=p-0.2*w;S.vb=S.va+w;dirty=true}
  draw();drawOv(true);requestAnimationFrame(tick)}
$('#play').onclick=play;
$('#mvol').value=Math.round((S.master??1)*100);$('#mvol').oninput=e=>{S.master=+e.target.value/100;if(live)live.g.master.gain.setTargetAtTime(0.85*S.master*S.master,actx.currentTime,0.02);$('#mvol').setAttribute('aria-valuetext',e.target.value+'%');clearTimeout(mvT);mvT=setTimeout(save,400)};
$('#loopBtn').onclick=()=>{S.loop=!S.loop;loopUI();if(live)restart();save()};
function loopUI(){$('#loopBtn').textContent='⟲ Loop: '+(S.loop?'on':'off');$('#loopBtn').classList.toggle('on',S.loop);$('#loopBtn').hidden=S.view!=='trans'}
function posText(p){const nd=live?nextDrop(p):null;$('#pos').textContent=fmtT(p*spb())+' · bar '+(Math.round(p*4)/4)+(nd!=null?' · drop in '+Math.ceil(nd-p)+(Math.ceil(nd-p)===1?' bar':' bars'):'')}
// bars-to-drop countdown: the next detected drop of any song that is playing (within 32 bars)
function nextDrop(p){if(!AUTO)return null;let best=null;S.songs.forEach((s,k)=>{if(!audible(k))return;const st=start(k);for(const b of mainDrops(k)){const t=st+b-(s.inBar||0);if(t>p+0.05&&t-p<=32&&songBarAt(segs(k),t)!=null&&(best==null||t<best))best=t}});return best}

// ---------- worker ----------
let WK=null,wid=0;const wcb=new Map();
try{WK=new Worker('js/worker.js?v=11');WK.onmessage=e=>{const m=e.data,c=wcb.get(m.id);if(!c)return;if(m.type==='progress'){c.prog&&c.prog(m.p);return}wcb.delete(m.id);m.type==='error'?c.rej(new Error(m.message)):c.res(m)}}catch(e){WK=null}
const work=(msg,tr,prog)=>new Promise((res,rej)=>{if(!WK)return rej(new Error('Analysis is not available in this browser'));const id=++wid;wcb.set(id,{res,rej,prog});WK.postMessage({...msg,id},tr||[])});
async function analyzeBuf(b){
  const L=b.getChannelData(0).slice(),R=(b.numberOfChannels>1?b.getChannelData(1):b.getChannelData(0)).slice();
  const dsr=11025,oc=new OfflineAudioContext(1,Math.ceil(b.duration*dsr),dsr),sN=oc.createBufferSource();sN.buffer=b;sN.connect(oc.destination);sN.start();
  const ds=(await oc.startRendering()).getChannelData(0);
  return(await work({type:'analyze',sr:b.sampleRate,ch:[L,R],ds,dsr},[L.buffer,R.buffer,ds.buffer])).result;
}

// key report: detected key, the key set by hand (if any) and the song's pitch profile, to tune key detection
async function keyReport(){const out=[],songs=[...LIB.values()].filter(r=>r.status==='ready'&&!r.demo);if(!songs.length)return toast('Add some songs first.');
  let i=0;for(const r of songs){i++;toast('Reading keys '+i+' of '+songs.length+'…');let k=null;
    try{const b=await decode(r.id);const dsr=11025,oc=new OfflineAudioContext(1,Math.ceil(b.duration*dsr),dsr),sN=oc.createBufferSource();sN.buffer=b;sN.connect(oc.destination);sN.start();const ds=(await oc.startRendering()).getChannelData(0);k=(await work({type:'key',ds,dsr},[ds.buffer])).result}catch(e){}
    out.push({name:r.name,bpm:r.bpm,detected:r.key?.manual?(r.key.auto||null):r.key?.camelot||null,mine:r.key?.manual?r.key.camelot:null,now:k&&k.camelot,alt:k&&k.alt,ch:k&&k.ch,chB:k&&k.chB,chT:k&&k.chT})}
  const txt='MIXLAB-KEYS '+JSON.stringify(out);let ok=false;try{await navigator.clipboard.writeText(txt);ok=true}catch(e){}
  if(!ok){const bl=new Blob([txt],{type:'text/plain'}),a=document.createElement('a');a.href=URL.createObjectURL(bl);a.download='mixlab-keys.txt';a.click()}
  const nm=out.filter(o=>o.mine).length;toast((ok?'Key report copied':'Key report saved as mixlab-keys.txt')+': '+out.length+' songs, '+nm+' set by hand. Paste or send it to Claude.')}
// ---------- Transition Lab: 2-3 song sketches saved on their own (stored like mixes, kind 'lab') ----------
const labSongs=d=>(d.songs||[]).map(s=>s.name);
function labRow(d){const L=d.lab||{},sg=d.songs||[],last=sg[sg.length-1];return{songs:labSongs(d),tl:sg.length>1&&last?last.tlen:0,rate:L.rate||0,notes:L.notes||'',usedIn:L.usedIn||[],first:sg[0]?.songId||null,lastId:last?.songId||null}}
const LABSEL=new Set();let LABADD=null;
function labRange(){const n=S.songs.length;if(n<2)return null;const st=starts(),last=n-1;return[Math.max(0,st[1]-16),st[last]+(S.songs[last].tlen||16)+16]}
async function labOpen(id){await flushMix();const str=await dbGet('kv','mix:'+id);if(!str)return toast('That lab transition could not be found.');await loadMix(str);
  if(S.songs.length>=2)openTrans(S.songs.length===3?1:1,S.songs.length===3);window.scrollTo({top:0,behavior:'smooth'})}
async function labNew(quiet){await flushMix();const n=MIXES.filter(x=>x.kind==='lab').length+1;await loadMix(JSON.stringify({v:2,kind:'lab',songs:[],mixId:uid(),mixName:'Lab '+n,lab:{rate:0,notes:'',usedIn:[]},master:S.master??1,keyLock:S.keyLock,loud:S.loud}));if(!quiet){toast('New lab transition. Your mix is untouched. Tap + This lab on 2 or 3 songs in Your songs.');document.getElementById('libsec')?.scrollIntoView({behavior:'smooth'})}}
async function labBack(gone){if(!gone)await flushMix();const id=localStorage.getItem('mixlab_lastmix');const m=MIXES.find(x=>x.id===id&&x.kind!=='lab')||MIXES.find(x=>x.kind!=='lab');if(!m){if(gone){await loadMix(JSON.stringify({v:2,songs:[],mixId:uid(),mixName:'Mix 1'}));return save()}return $('#mixNew').click()}await loadMix(await dbGet('kv','mix:'+m.id));toast('Back to '+S.mixName+'.')}
// copy songs (with their points, versions and alignment) into a new lab entry; ix = indexes in the current mix
async function sendToLab(ix){const st=starts(),map={};const songs=ix.map((k,i)=>{const n=JSON.parse(JSON.stringify(S.songs[k]));map[S.songs[k].uid]=n.uid=uid();n.lock=false;n.split=false;n.entry=i?st[k]-st[ix[i-1]]:0;return n});
  songs.forEach(n=>{n.outU=n.outU&&map[n.outU]?map[n.outU]:null});songs[0].tlen=songs[0].tlen||16;
  const d={v:2,kind:'lab',songs,mixId:uid(),mixName:songs.map(x=>x.name.replace(/\s*\(.*?\)\s*/g,'').slice(0,22)).join(' → '),lab:{rate:S.songs[ix[1]].rate||0,notes:'',usedIn:[S.mixId]},master:S.master??1,keyLock:S.keyLock,loud:S.loud,mixBpm:S.mixBpm,echo:S.echo,snap:S.snap};
  await dbPut('kv',JSON.stringify(d),'mix:'+d.mixId);MIXES.push(Object.assign({id:d.mixId,name:d.mixName,t:Date.now(),n:songs.length,kind:'lab'},labRow(d)));await dbPut('kv',MIXES,'mixes');renderLab();return d}
// put a lab transition into the current mix after song k. If song k is the lab's first song, the lab's other songs join it
// (lined up on the same audio, its transition points copied over); otherwise all lab songs come in after song k. Nothing else moves.
function insertLab(L,k){const ls=L.songs;if(ls.length<2)return 0;const st=starts(),map={};const lst=[0];for(let i=1;i<ls.length;i++)lst.push(lst[i-1]+ls[i].entry);
  const N=k!=null&&k>=0?S.songs[k]:null,merge=N&&N.songId===ls[0].songId;let base,first;
  if(merge){base=st[k]+(ls[0].inBar||0)-(N.inBar||0);map[ls[0].uid]=N.uid;first=1;
    const sh=(ls[0].inBar||0)-(N.inBar||0),w0=lst[1]-1e-6,w1=Math.max(...ls.slice(1).map((x,i)=>lst[i+1]+(x.tlen||0)))+1e-6;
    for(const q of KEYS){const add=ls[0].lanes[q].filter(p=>p[0]>=w0&&p[0]<=w1).map(p=>[p[0]+sh,...p.slice(1)]);if(!add.length)continue;N.lanes[q]=N.lanes[q].filter(p=>p[0]<w0+sh||p[0]>w1+sh).concat(add).sort((a,b)=>a[0]-b[0])}
    N.end=null}
  else{base=N?st[k]+Math.max(0,Math.round(songQuietEnd(k)-32-st[k])):0;first=0}
  const abs=S.songs.map((s,j)=>({s,t:st[j],old:true}));
  const add=ls.slice(first).map((c,i)=>{const n=JSON.parse(JSON.stringify(c));map[c.uid]=n.uid=uid();n.lock=false;return{s:n,t:base+lst[i+first],old:false}});
  add.forEach(a=>{const u=a.s.outU;a.s.outU=u&&map[u]?map[u]:null});
  const all=abs.concat(add).sort((x,y)=>x.t-y.t||(x.old===y.old?0:x.old?-1:1));if(abs.length&&all[0]!==abs[0]){all.splice(all.indexOf(abs[0]),1);all.unshift(abs[0])}
  S.songs=all.map(a=>a.s);S.songs.forEach((s,j)=>{s.entry=j?Math.max(0,all[j].t-all[j-1].t):0});
  add.forEach(a=>{const j=S.songs.indexOf(a.s);if(j>0&&!a.s.outU&&a.s.tlen>0)genRows(j,genIds(j))});return add.length}
async function labMark(labId,mixId){const str=await dbGet('kv','mix:'+labId);if(!str)return;const d=JSON.parse(str);d.lab=d.lab||{};d.lab.usedIn=[...new Set([...(d.lab.usedIn||[]),mixId])];await dbPut('kv',JSON.stringify(d),'mix:'+labId);const r=MIXES.find(x=>x.id===labId);if(r)Object.assign(r,labRow(d));await dbPut('kv',MIXES,'mixes')}
async function labAddTo(labId,mixId,after){const L=JSON.parse(await dbGet('kv','mix:'+labId));await flushMix();await loadMix(await dbGet('kv','mix:'+mixId));snap();
  const k=after==='end'?S.songs.length-1:+after;const n=insertLab(L,k);fixSel();renderAll();changed();await labMark(labId,S.mixId);LABADD=null;
  toast('Added '+n+' song'+(n>1?'s':'')+' from the lab to '+S.mixName+'. Everything else stayed where it was.')}
async function labChain(){const rows=MIXES.filter(x=>x.kind==='lab'&&LABSEL.has(x.id));if(rows.length<2)return toast('Tick at least two lab transitions to chain.');
  // order: start with one whose first song is no other's last song, then follow last song -> first song
  let left=rows.slice(),cur=left.find(r=>!left.some(o=>o!==r&&o.lastId===r.first))||left[0];const ord=[];
  while(cur){ord.push(cur);left=left.filter(r=>r!==cur);cur=left.find(r=>r.first===ord[ord.length-1].lastId)||left[0]}
  await flushMix();const n=MIXES.filter(x=>x.kind!=='lab').length+1;await loadMix(JSON.stringify({v:2,songs:[],mixId:uid(),mixName:'Chain mix '+n,master:S.master??1,keyLock:S.keyLock,loud:S.loud}));
  let joined=0;for(const r of ord){const L=JSON.parse(await dbGet('kv','mix:'+r.id));if(!S.songs.length){const map={};S.songs=L.songs.map(c=>{const x=JSON.parse(JSON.stringify(c));map[c.uid]=x.uid=uid();return x});S.songs.forEach(x=>{x.outU=x.outU&&map[x.outU]?map[x.outU]:null})}
    else{if(S.songs[S.songs.length-1].songId===L.songs[0].songId)joined++;insertLab(L,S.songs.length-1)}}
  fixSel();renderAll();changed();for(const r of ord)await labMark(r.id,S.mixId);LABSEL.clear();
  toast('Built '+S.mixName+' from '+ord.length+' lab transitions'+(joined?' ('+joined+' joined on a shared song)':'')+'.')}
function renderLab(){const el=$('#labList');if(!el)return;const labs=MIXES.filter(x=>x.kind==='lab').sort((a,b)=>b.t-a.t),mixes=MIXES.filter(x=>x.kind!=='lab'),isLab=S.kind==='lab';
  $('#labBar').hidden=!isLab;$('#toLab').hidden=isLab;if(isLab){const n=S.songs.length;$('#labTr').hidden=n<2;$('#labArr').hidden=n<2;$('#labTr').textContent=n===3?'⇄ Edit triple':'⇄ Edit transition'}$('#vLab').classList.toggle('on',isLab);if(isLab){$('#labName').textContent=S.mixName||'Lab';const L=S.lab||(S.lab={});if(document.activeElement!==$('#labNotes'))$('#labNotes').value=L.notes||'';
    $('#labRate').innerHTML=[1,2,3,4,5].map(n=>`<button class="star ${n<=(L.rate||0)?'on':''}" data-lrate="${n}" aria-label="Rate ${n} of 5">${n<=(L.rate||0)?'★':'☆'}</button>`).join('');
    $('#labHint').textContent=S.songs.length<2?'Add '+(2-S.songs.length)+' more song'+(S.songs.length===1?'':'s')+' from Your songs (up to 3).':S.songs.length+' songs. Edit it in Transitions; versions, A/B and Save as my preset all work here.'}
  $('#labChain').disabled=LABSEL.size<2;
  el.innerHTML=labs.length?labs.map(r=>{const used=(r.usedIn||[]).map(id=>MIXES.find(m=>m.id===id)).filter(Boolean);
    return `<div class="item labrow ${r.id===S.mixId?'on':''}" data-lab="${esc(r.id)}"><label style="margin:0"><input type="checkbox" data-lsel="${esc(r.id)}" ${LABSEL.has(r.id)?'checked':''} aria-label="Pick for chain"></label>
    <div class="t"><div><b>${esc(r.name)}</b>${r.rate?' <span class="hint" style="margin:0">'+'★'.repeat(r.rate)+'</span>':''}</div><div class="m">${(r.songs||[]).map(esc).join(' → ')||'no songs yet'}${r.tl?' · '+r.tl+' bars':''}${used.length?' · <span class="tag">used in '+used.map(m=>esc(m.name)).join(', ')+'</span>':''}</div>${r.notes?`<div class="m">${esc(r.notes.slice(0,120))}</div>`:''}
    ${LABADD===r.id?`<div class="tools" style="margin-top:6px"><select data-lmix aria-label="Mix to add to" style="width:auto">${mixes.map(m=>`<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select><select data-lpos aria-label="Where" style="width:auto"></select><button class="sm pri" data-lgo="${esc(r.id)}">Add</button><button class="sm" data-lcancel="1">Cancel</button></div>`:''}</div>
    <button class="sm" data-laud="${esc(r.id)}" title="Open it and play the transition on a loop">▶ Audition</button><button class="sm" data-lopen="${esc(r.id)}">Open</button><button class="sm" data-ladd="${esc(r.id)}" ${r.n<2?'disabled':''}>+ Add to mix</button><button class="sm" data-lmp3="${esc(r.id)}" ${r.n<2?'disabled':''}>MP3</button><button class="xs" data-ldel="${esc(r.id)}" aria-label="Delete">✕</button></div>`}).join(''):'<p class="hint">No lab transitions yet. Tap + New lab transition, or send one from a mix with 🧪 Send to Lab in Transitions.</p>';
  if(LABADD){const ms=el.querySelector('[data-lmix]');if(ms){const fill=async()=>{const d=JSON.parse(await dbGet('kv','mix:'+ms.value)||'{"songs":[]}'),lab=MIXES.find(x=>x.id===LABADD);
    el.querySelector('[data-lpos]').innerHTML=d.songs.map((s2,i)=>`<option value="${i}" ${i===d.songs.length-1?'selected':''}>after ${i+1}. ${esc(s2.name.slice(0,26))}${lab&&s2.songId===lab.first?' (joins it)':''}</option>`).join('')||'<option value="end">as the first songs</option>'};ms.onchange=fill;fill()}}}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-lopen],[data-ladd],[data-lgo],[data-lcancel],[data-lmp3],[data-ldel],[data-laud],[data-lrate]');if(!b)return;const d=b.dataset;
  if(d.lrate){const L=S.lab||(S.lab={});const n=+d.lrate;L.rate=L.rate===n?0:n;save();renderLab();return}
  if(d.lopen)return labOpen(d.lopen);
  if(d.laud){await labOpen(d.laud);const w=trWin();if(w){S.play=w[0]-4;play()}return}
  if(d.ladd){LABADD=LABADD===d.ladd?null:d.ladd;renderLab();return}
  if(d.lcancel){LABADD=null;renderLab();return}
  if(d.lgo){const row=b.closest('.labrow');return labAddTo(d.lgo,row.querySelector('[data-lmix]').value,row.querySelector('[data-lpos]').value)}
  if(d.lmp3){if(S.mixId!==d.lmp3)await labOpen(d.lmp3);const r=labRange();if(!r)return toast('This lab transition needs 2 songs.');document.getElementById('out')?.scrollIntoView({behavior:'smooth'});return exportMix(true,r)}
  if(d.ldel){if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='?';setTimeout(()=>{b.dataset.sure='';b.textContent='✕'},2500);return}
    const id=d.ldel;await trashPut(id);MIXES=MIXES.filter(x=>x.id!==id);await dbPut('kv',MIXES,'mixes');await dbDel('kv','mix:'+id);LABSEL.delete(id);if(S.mixId===id){clearTimeout(svT);return labBack(true)}renderLab();toast('Lab transition deleted. Bring it back from ↩ Recently deleted at the top of Arrange.')}});
document.addEventListener('change',e=>{const c=e.target.closest('[data-lsel]');if(!c)return;c.checked?LABSEL.add(c.dataset.lsel):LABSEL.delete(c.dataset.lsel);renderLab()});

// ---------- library ----------
const LIB=new Map(),FILES=new Map(),DEC=new Map();let queue=[],busy=false;
const songName=f=>f.name.replace(/\.[^.]+$/,'').replace(/_/g,' ');
// ---------- name cleaner: strips (Official Video), (Free Download), label tags, file junk; keeps artist, title, feat. and remix/bootleg/VIP ----------
// keeps artist, title, feat. and remix/bootleg/VIP/edit info; drops video/download/label tags and file junk
const KEEP=/\b(remix|rmx|bootleg|vip|flip|edit|mix|rework|refix|version|cover|dub|feat|ft|featuring|with|acapella|instrumental)\b/i;
const JUNK=/\b(official|video|audio|visuali[sz]er|lyrics?|free\s*(download|dl)|download|out now|premiere|hq|hd|4k|1080p|720p|explicit|clean|release|records|recordings|music|monstercat|ncs|ukf|lyric|mv|clip|full\s*track|kbps|mp3|copyright free|no copyright)\b/i;
function cleanName(n){let s=String(n||'');
  s=s.replace(/_/g,' ').replace(/\s+/g,' ').trim();
  s=s.replace(/^[0-9a-f]{8}-(?=\S)/i,'');                                  // upload id prefix
  s=s.replace(/^(?:[\w-]+\.)+(?:com|net|org|io|cc|to|me|app)\s*[-–|]\s*/i,''); // site prefix (y2mate.com - ...)
  s=s.replace(/^\d{1,3}\s*[.\-–)]\s+/,'');                                 // track number
  // bracket groups: drop junk ones and label tags, keep remix/feat ones
  s=s.replace(/\s*[(\[{【]([^()\[\]{}【】]*)[)\]}】]/g,(m,t)=>{const sq=/^\s*[\[{【]/.test(m);
    if(KEEP.test(t)&&!/\b(official|video|visuali[sz]er|free\s*(download|dl))\b/i.test(t))return m;
    if(JUNK.test(t)||sq||/^\s*\d+\s*$/.test(t)||/^[A-Za-z0-9_-]{11}$/.test(t.trim()))return '';return m});
  // unbracketed junk at the end: "- OFFICIAL VIDEO", "Official Music Video", "Free Download", " - Copy", youtube ids
  for(let i=0;i<4;i++){const b=s;
    s=s.replace(/\s*[-–|]?\s*\b(official\s+)?(hd\s+|hq\s+)?(music\s+|lyric\s+)?(video|audio|visuali[sz]er|lyrics)\s*$/i,m=>/official|video|visuali|lyric|audio/i.test(m)&&!/^\s*[-–|]?\s*audio\s*$/i.test(m)||/official/i.test(m)?'':m);
    s=s.replace(/\s*[-–|]?\s*\bof+i+c+i+a+l\s*$/i,'').replace(/\s*[-–|]?\s*\b(monstercat|ncs|ukf|hospital|liquicity|viper|rameses|[a-z]+)\s+release\s*$/i,'').replace(/\s*[-–|]?\s*free\s*(download|dl)\s*$/i,'').replace(/\s*[-–|]?\s*(out now|premiere|hq|hd|4k)\s*$/i,'').replace(/\s*-\s*copy\s*$/i,'').replace(/\s*\(\d+\)\s*$/,'');
    s=s.replace(/[\s_-]+(?=[A-Za-z0-9_-]{11}$)(?=.*\d)(?=.*[A-Z])(?=.*[a-z])[A-Za-z0-9_-]{11}$/,'');
    if(s===b)break}
  s=s.replace(/\bfeat\s+/i,'feat. ').replace(/\bft\s+/i,'ft. ');
  s=s.replace(/\s+/g,' ').replace(/\s*[-–|,]+\s*$/,'').replace(/^\s*[-–|,]+\s*/,'').replace(/\(\s*\)|\[\s*\]/g,'').trim();
  return s||String(n)}
let CLEAN=null; // {ids,rows:[[id,old,new,on]],undo}
function cleanPlan(ids){return ids.map(id=>LIB.get(id)).filter(r=>r&&!r.demo).map(r=>[r.id,r.name,cleanName(r.name),true]).filter(x=>x[2]!==x[1])}
function cleanUI(){const el=$('#cleanBox');if(!el)return;el.hidden=!CLEAN;if(!CLEAN)return;
  const auto='<label class="hint" style="margin:6px 0 0;display:flex;gap:6px;align-items:center"><input type="checkbox" data-clauto="1" '+(localStorage.getItem('mixlab_autoclean')==='1'?'checked':'')+'> Clean names of new songs automatically</label>';
  if(CLEAN.undo){el.innerHTML='<b>'+CLEAN.undo.length+' name'+(CLEAN.undo.length>1?'s':'')+' cleaned.</b> <button class="sm" data-cl="undo">Undo</button> <button class="sm" data-cl="close">Close</button>'+auto;return}
  const R=CLEAN.rows;if(!R.length){el.innerHTML='<span class="hint" style="margin:0">All '+(CLEAN.ids.length>1?CLEAN.ids.length+' names look clean already':'of this name looks clean already')+'.</span> <button class="sm" data-cl="close">Close</button>'+auto;return}
  const on=R.filter(r=>r[3]).length;
  el.innerHTML='<div class="hint" style="margin:0 0 4px">'+R.length+' name'+(R.length>1?'s':'')+' can be cleaned. Untick any you want to keep, or tap the new name to edit it.</div>'
   +R.map((r,i)=>'<label class="clrow"><input type="checkbox" data-cli="'+i+'" '+(r[3]?'checked':'')+'><span class="old">'+esc(r[1])+'</span><span class="arr">→</span><input type="text" class="clnew" data-cln="'+i+'" value="'+esc(r[2])+'" aria-label="New name for '+esc(r[1])+'"></label>').join('')
   +'<div class="tools" style="margin-top:6px"><button class="sm pri" data-cl="go" '+(on?'':'disabled')+'>Clean '+on+' name'+(on===1?'':'s')+'</button><button class="sm" data-cl="close">Cancel</button></div>'+auto}
function cleanOpen(ids){CLEAN={ids,rows:cleanPlan(ids)};cleanUI();$('#cleanBox').scrollIntoView({block:'nearest',behavior:'smooth'})}
// rename songs everywhere: library, the open mix, every saved mix and lab (song and vocal names are copies)
async function renameSongs(map){const ids=Object.keys(map);if(!ids.length)return;
  for(const id of ids){const r=LIB.get(id);if(!r)continue;if(!r.orig)r.orig=r.name;r.name=map[id];await dbPut('songs',r)}
  const fix=d=>{let n=0;for(const s of d.songs||[])if(map[s.songId]!=null){s.name=map[s.songId];n++}for(const v of d.vox||[])if(map[v.songId]!=null){v.name=map[v.songId];n++}return n};
  fix(S);save();await flushMix();
  for(const m of MIXES){if(m.id===S.mixId)continue;const str=await dbGet('kv','mix:'+m.id);if(!str)continue;try{const d=JSON.parse(str);if(fix(d)){await dbPut('kv',JSON.stringify(d),'mix:'+m.id);if(m.kind==='lab')Object.assign(m,labRow(d))}}catch(e){}}
  await dbPut('kv',MIXES,'mixes');renderLib();renderAll();if(typeof renderLab==='function')renderLab()}

// duplicate check: the same file under any name is skipped; a song with a very similar name asks first.
// remix / VIP / bootleg / edit versions count as different songs, so those are added.
async function fileHash(f){try{const b=await f.arrayBuffer();if(crypto.subtle){const d=await crypto.subtle.digest('SHA-256',b);return[...new Uint8Array(d).slice(0,12)].map(x=>x.toString(16).padStart(2,'0')).join('')}
  const u=new Uint8Array(b);let h1=0x811c9dc5,h2=0;for(let i=0;i<u.length;i++){h1=Math.imul(h1^u[i],16777619);h2=(h2*31+u[i])|0}return(h1>>>0).toString(16)+(h2>>>0).toString(16)}catch(e){return null}}
async function recHash(r){if(r.hash)return r.hash;const f=await fileOf(r.id);if(!f)return null;r.hash=await fileHash(f);if(r.hash)await dbPut('songs',r);return r.hash}
const VERW_UNUSED=/\b(remix|vip|bootleg|edit|flip|rework|refix|dub|remaster(ed)?|extended|instrumental|acapella|cover|mashup|re-?edit|mix|version|live)\b/i;
function nameParts(n){const c=cleanName(n).toLowerCase().replace(/[([]\s*(feat|ft)\b[^)\]]*[)\]]/g,' ').replace(/\b(feat|ft)\b\.?[^([-]*/g,' ').replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim().split(' ').filter(w=>w&&!/^(feat|ft|and|x|the)$/.test(w));
  const V=new Set(['remix','vip','bootleg','edit','flip','rework','refix','dub','remaster','remastered','extended','instrumental','acapella','cover','mashup','reedit','mix','version','live','radio','clip']);
  return{base:new Set(c.filter(w=>!V.has(w))),ver:[...new Set(c.filter(w=>V.has(w)))].sort().join(' ')}}
function nameSim(a,b){const A=nameParts(a),B=nameParts(b);if(A.ver!==B.ver)return 0;let i=0;for(const w of A.base)if(B.base.has(w))i++;const u=A.base.size+B.base.size-i;return u?i/u:0}
let DUPQ=[];
function dupUI(){const el=$('#dupBox');el.hidden=!DUPQ.length;if(!DUPQ.length){el.innerHTML='';return}
  el.innerHTML=`<b>${DUPQ.length===1?'Is this a song you already have?':DUPQ.length+' songs look like ones you already have'}</b><p class="hint" style="margin:2px 0 6px">The names are very close. Add it anyway if it is a different version.</p>`+
  DUPQ.map((d,i)=>`<div class="row" style="gap:6px;align-items:center;margin:4px 0;flex-wrap:wrap"><span style="flex:1 1 220px;min-width:0"><b>${esc(songName(d.f))}</b><br><span class="hint" style="margin:0">looks like ${esc(d.name)}${d.why?' · '+esc(d.why):''}</span></span><button class="sm" data-dup="add:${i}">Add anyway</button><button class="sm" data-dup="skip:${i}">Skip</button></div>`).join('')+
  (DUPQ.length>1?'<div class="row" style="gap:6px;margin-top:6px"><button class="sm" data-dup="addall">Add all</button><button class="sm" data-dup="skipall">Skip all</button></div>':'')}
$('#dupBox').onclick=async e=>{const b=e.target.closest('[data-dup]');if(!b)return;const[a,i]=b.dataset.dup.split(':');
  if(a==='add'){const d=DUPQ.splice(+i,1)[0];dupUI();await addFiles([d.f],true)}else if(a==='skip'){DUPQ.splice(+i,1);dupUI()}
  else if(a==='addall'){const fs=DUPQ.map(d=>d.f);DUPQ=[];dupUI();await addFiles(fs,true)}else{DUPQ=[];dupUI()}};
async function addFiles(list,force){
  let added=0;const newIds=[],skipped=[],asked=[];
  for(const f of list){
    const nm0=songName(f),lib=[...LIB.values()].filter(r=>!r.demo);
    if(!force){
      // same bytes = same file, whatever it is called (only files of the exact same size can match, so this stays quick)
      const same=lib.filter(r=>r.size===f.size);let dup=null;
      if(same.length){const h=await fileHash(f);for(const r of same){if(h&&await recHash(r)===h){dup=r;break}}}
      if(!dup)dup=lib.find(r=>(r.name===nm0||r.orig===nm0||r.name===cleanName(nm0))&&r.size===f.size)||null;
      if(dup){skipped.push(dup.name);continue}
      // same song name (after cleaning) and almost the same size = another copy of the same download: skip
      const near=lib.map(r=>[r,Math.max(nameSim(nm0,r.name),r.orig?nameSim(nm0,r.orig):0)]).filter(x=>x[1]>=0.6).sort((a,b)=>b[1]-a[1])[0];
      if(near&&near[1]>=0.999&&Math.abs(near[0].size-f.size)<=0.02*f.size){skipped.push(near[0].name);continue}
      if(near&&!DUPQ.some(d=>d.f===f)){const r=near[0];asked.push(f);DUPQ.push({f,id:r.id,name:r.name,why:near[1]>=0.999?'same name, different file':'similar name'});continue}
    }
    const id='s'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
    const ac=localStorage.getItem('mixlab_autoclean')==='1',nm=ac?cleanName(nm0):nm0;
    const rec={id,name:nm,...(nm!==nm0?{orig:nm0}:{}),size:f.size,added:Date.now(),status:'queued'};
    rec.cat='waiting';newIds.push(id);LIB.set(id,rec);FILES.set(id,f);await dbPut('files',f,id);await dbPut('songs',rec);queue.push(id);added++;
    if(!force)fileHash(f).then(h=>{if(h&&LIB.get(id)){LIB.get(id).hash=h;dbPut('songs',LIB.get(id))}});
  }
  dupUI();if(asked.length)$('#dupBox').scrollIntoView({block:'nearest',behavior:'smooth'});
  renderLib();runQueue();
  const msg=[];if(added)msg.push('Added '+added+' song'+(added>1?'s':'')+' to Waiting. Analysing…');if(skipped.length)msg.push('Skipped '+skipped.length+' you already have: '+skipped.slice(0,3).join(', ')+(skipped.length>3?'…':'')+'.');if(asked.length)msg.push(asked.length+' need'+(asked.length>1?'':'s')+' a check above your songs.');if(msg.length)toast(msg.join(' '));
  if(added){CATF='waiting';renderLib();const nids=newIds.filter(id=>{const r=LIB.get(id);return r&&cleanName(r.name)!==r.name});if(nids.length){cleanOpen(nids);const h=$('#cleanBox .hint');if(h)h.textContent='New songs: '+nids.length+' name'+(nids.length>1?'s':'')+' can be cleaned now. Untick any to keep, or edit the new name.'}}
}
$('#fadd').onchange=e=>{addFiles([...e.target.files]);e.target.value=''};
async function fileOf(id){return FILES.get(id)||await dbGet('files',id)}
async function decode(id){
  if(DEC.has(id))return DEC.get(id);
  const f=await fileOf(id);if(!f)throw new Error('A song file is missing. Add it again.');
  const b=await ctx().decodeAudioData(await f.arrayBuffer());
  if(!LIB.get(id)?.demo){DEC.set(id,b);if(DEC.size>3){const k=[...DEC.keys()].find(x=>x!==id&&!LIB.get(x)?.demo);if(k)DEC.delete(k)}}
  return b;
}
async function runQueue(){
  if(busy)return;busy=true;
  while(queue.length){
    const id=queue.shift(),rec=LIB.get(id);if(!rec)continue;
    rec.status='analysing';renderLib();
    try{const f=await fileOf(id);const b=await ctx().decodeAudioData(await f.arrayBuffer()),r=await analyzeBuf(b);
      Object.assign(rec,{status:'ready',dur:b.duration,bpm:r.bpm,offset:r.offset,key:r.key,lufs:r.lufs,peak:r.peak,pf:r.peaks.f,pl:r.peaks.l});
    }catch(e){rec.status='error';rec.err=String(e.message||e)}
    await dbPut('songs',rec);renderLib();renderAll();if(SP.cur)plRender();
  }
  busy=false;
}
async function loadLib(){
  DB=await idb();
  if(!DB){$('#libinfo').textContent='This browser is not letting Mix Lab store songs here, so songs need adding again after a reload.';}
  else{
    try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(e){}
    for(const r of (await dbAll('songs'))||[]){LIB.set(r.id,r);if(r.status!=='ready'&&r.status!=='error'){r.status='queued';queue.push(r.id)}}
    const pj=await dbGet('kv','project');
    if(pj){try{const j=migrate(JSON.parse(pj));if(j&&(j.savedAt||0)>(S.savedAt||0))S=Object.assign(S,j)}catch(e){}}
  }
  S.songs=S.songs.filter(s=>LIB.has(s.songId)||String(s.songId).startsWith('demo'));
  fixSel();renderLib();renderAll();runQueue();snapList();
  MIXES=(await dbGet('kv','mixes'))||[];save();
  if(S.songs.some(s=>String(s.songId).startsWith('demo')&&!LIB.has(s.songId)))demo(true);
  setTimeout(rekeyOld,4000);trashUI();
}
// songs analysed before key detection v2 get their key read again in the background; hand-set keys stay, only .auto updates
const KEY_V=3;let REKEY=false;
async function rekeyOld(){if(REKEY||!WK)return;REKEY=true;let n=0,ch=0;
  try{for(const r of [...LIB.values()]){if(r.demo||r.status!=='ready'||(r.key?.v||1)>=KEY_V)continue;
    while(busy||live||loading)await new Promise(z=>setTimeout(z,3000));
    try{const f=await fileOf(r.id);if(!f)continue;const b=await ctx().decodeAudioData(await f.arrayBuffer());const dsr=11025,oc=new OfflineAudioContext(1,Math.ceil(b.duration*dsr),dsr),sN=oc.createBufferSource();sN.buffer=b;sN.connect(oc.destination);sN.start();const ds=(await oc.startRendering()).getChannelData(0);
      const k=(await work({type:'key',ds,dsr},[ds.buffer])).result;delete k.extra;delete k.ch;delete k.chB;delete k.chT;
      if(r.key?.manual)r.key=Object.assign({},k,{camelot:r.key.camelot,name:r.key.name,manual:true,auto:k.camelot,unsure:false});
      else{if(r.key?.camelot&&r.key.camelot!==k.camelot)ch++;r.key=k}
      n++;await dbPut('songs',r);renderLib();renderAll()}catch(e){}
    await new Promise(z=>setTimeout(z,200))}}finally{REKEY=false}
  if(n)toast('Keys re-read with the new detector: '+n+' song'+(n>1?'s':'')+(ch?', '+ch+' changed':'')+'. Keys marked ? are unsure.')}
// a song can be shifted up/down in semitones (s.semi) to fix a key clash; each semitone is 7 steps round the Camelot wheel
function camShift(c,n){if(!c||!n)return c;const num=parseInt(c),l=c.slice(-1);return(((num-1+7*n)%12+12)%12+1)+l}
function keyOf(k){const r=recOf(k),s=S.songs[k];return r?.key?.camelot?camShift(r.key.camelot,s?.semi||0):null}
// smallest shift (±1, ±2 semitones) that makes song k's key work with the song before
function fixSemi(k,j){if(j==null)j=outOf(k);const a=keyOf(j),r=recOf(k);if(!a||!r?.key)return null;for(const n of[1,-1,2,-2,3,-3]){const t=(S.songs[k].semi||0)+n;if(Math.abs(t)<=3&&keyOk(a,camShift(r.key.camelot,t)))return n}return null}
const clearTri=k=>{[k,k+1].forEach(i=>{if(S.songs[i])S.songs[i].tri=null})};
function keyName(k){const c=keyOf(k),n=KEYLIST.find(x=>x[0]===c);return n?n[1]:''}
function camNum(k){return k&&+String(k).slice(0,-1)}
function keyOk(a,b){if(!a||!b)return false;const na=camNum(a),nb=camNum(b),la=a.slice(-1),lb=b.slice(-1);if(na===nb)return true;return la===lb&&((na-nb+12)%12===1||(nb-na+12)%12===1)}
// key relationships from Deniz's DnB Camelot guide: a = outgoing key, b = incoming key.
// t: 'm' = match (same/relative/neighbour), 'g' = guide move (works, changes the mood), 'x' = clash
function keyRel(a,b){if(!a||!b)return null;const na=camNum(a),nb=camNum(b),la=a.slice(-1),lb=b.slice(-1),d=(nb-na+12)%12,same=la===lb,m=(l,n,t,tip)=>({l,n,t,tip});
  if(same&&d===0)return m('Same key','same',  'm','Same tonic and scale');
  if(!same&&d===0)return m('Relative','rel','m','Same seven notes, different home note');
  if(same&&(d===1||d===11))return m('Neighbour '+(d===1?'+1':'−1'),'nb','m','Six shared notes, same mode');
  if(!same&&(d===1||d===11))return m('Diagonal '+(d===1?'+1':'−1'),'diag','g','Six shared notes, mode flips');
  if(same&&d===2)return m('Whole tone +2','w2','g','Five shared notes, lifts the energy');
  if(same&&d===10)return m('Whole tone −2','w2d','g','Five shared notes, drops the energy');
  if(!same&&d===(la==='A'?3:9))return m('Parallel','par','g','Same home note, '+(la==='A'?'minor to major':'major to minor'));
  if(!same&&d===(la==='A'?4:8))return m('V pair','v','g','Dominant pair, '+(la==='A'?'minor to its V major':'major to its minor'));
  if(same&&d===7)return m('Semitone +1','s7','g','Home note rises a semitone, energy boost');
  if(same&&d===5)return m('Semitone −1','s7d','g','Home note drops a semitone');
  return m('Clash','x','x','Not one of the guide moves, may sound off');}
const keyCls=r=>r?(r.t==='m'?'ok':r.t==='g'?'mid':'bad'):'';
// one-line HTML badge for a relationship, used in chips, heads and lists
const relTag=(a,b)=>{const r=keyRel(a,b);return r?`<span class="krel ${keyCls(r)}" title="${esc(r.tip)}">${esc(r.l)}</span>`:''};
const keyQ=r=>r?.key?.unsure&&!r.key.manual?'?':'';
// keys can be corrected by hand (tap the key in Your songs); the fix is saved with the song
const KNAMES=['C','D♭','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
const KEYLIST=(()=>{const o=[];for(let pc=0;pc<12;pc++)for(const mi of[true,false]){const rel=mi?(pc+3)%12:pc;o.push([((rel*7+7)%12+1)+(mi?'A':'B'),KNAMES[pc]+(mi?' minor':' major')])}return o.sort((a,b)=>parseInt(a[0])-parseInt(b[0])||a[0].slice(-1).localeCompare(b[0].slice(-1)))})();
let KEYED=null;
// song categories: every song starts in Waiting until it's sorted into Main, Hybrid or Support (rec.cat)
const CATS=[['waiting','Waiting'],['main','Main'],['hybrid','Hybrid'],['support','Support']];
const catOf=r=>r.cat||'waiting';
let CATF=(()=>{try{return localStorage.getItem('mixlab_cat')||''}catch(e){return''}})(),RENAME=null;
function catTabs(){const el=$('#catTabs');if(!el)return;const all=[...LIB.values()].filter(r=>!r.demo),n=c=>all.filter(r=>catOf(r)===c).length;
  if(CATF&&CATF!=='all'&&!CATS.some(c=>c[0]===CATF))CATF='';if(!CATF)CATF=n('waiting')?'waiting':'all';
  el.innerHTML=[...CATS,['all','All']].map(([c,l])=>`<button class="sm ${CATF===c?'on':''}" role="tab" aria-selected="${CATF===c}" data-catf="${c}">${l} ${c==='all'?all.length:n(c)}</button>`).join('')}
async function setCat(ids,c){for(const id of ids){const r=LIB.get(id);if(!r)continue;r.cat=c;await dbPut('songs',r)}renderLib()}
function renderLib(){
  const q=$('#lq').value.trim().toLowerCase(),last=S.songs.length?LIB.get(S.songs[S.songs.length-1].songId)?.key?.camelot:null;
  // filters: BPM range, key (exact or fits the last song), tag; sort by name / newest / BPM / key
  const bmin=+$('#lbMin').value||0,bmax=+$('#lbMax').value||1e9,kf=$('#lKey').value,tf=$('#lTag').value,so=$('#lSort').value,lastK=S.songs.length?keyOf(S.songs.length-1):null;
  const fit=r=>{if(r.status==='ready'){if(r.bpm<bmin||r.bpm>bmax)return false;if(kf==='fit'&&!(lastK&&keyOk(lastK,r.key.camelot)))return false;if(kf&&kf!=='fit'&&r.key.camelot!==kf)return false}else if(bmin||bmax<1e9||kf)return false;
    if(tf&&!(r.tags||[]).includes(tf))return false;return true};
  const cmp={name:(a,b)=>a.name.localeCompare(b.name),new:(a,b)=>(b.added||0)-(a.added||0),bpm:(a,b)=>(a.bpm||0)-(b.bpm||0)||a.name.localeCompare(b.name),key:(a,b)=>(parseInt(a.key?.camelot)||99)-(parseInt(b.key?.camelot)||99)||String(a.key?.camelot).localeCompare(String(b.key?.camelot))}[so]||((a,b)=>a.name.localeCompare(b.name));
  catTabs();const rows=[...LIB.values()].filter(r=>!r.demo&&(CATF==='all'||catOf(r)===CATF)&&(!q||r.name.toLowerCase().includes(q)||(r.tags||[]).some(t=>t.toLowerCase().includes(q)))&&fit(r)).sort(cmp);
  const allTags=[...new Set([...LIB.values()].flatMap(r=>r.tags||[]))].sort();const ts=$('#lTag');if(ts.dataset.list!==allTags.join('|')){ts.dataset.list=allTags.join('|');ts.innerHTML='<option value="">Any tag</option>'+allTags.map(t=>`<option ${t===tf?'selected':''}>${esc(t)}</option>`).join('');ts.hidden=!allTags.length}
  $('#lCount').textContent=rows.length+' of '+[...LIB.values()].filter(r=>!r.demo).length+' songs';
  // next-song suggestions: best matches for the last song in the mix (key, BPM, energy)
  let sug='';if(false){const lk=S.songs.length-1,lr=Object.assign({},recOf(lk),{key:{camelot:keyOf(lk)}});
    const c=[...LIB.values()].filter(r=>!r.demo&&r.status==='ready'&&!S.songs.some(s=>s.songId===r.id)).map(r=>[pairCost(lr,r),r]).sort((x,y)=>x[0]-y[0]).slice(0,4);
    if(c.length&&window.SUGF&&SUGF())sug=`<div class="sug"><div class="hint" style="margin:0">Good next songs after <b>${esc(S.songs[lk].name)}</b> <button class="xs fold" data-sugf="1">Show</button></div></div>`;else if(c.length)sug=`<div class="sug"><div class="hint" style="margin:0 0 4px">Good next songs after <b>${esc(S.songs[lk].name)}</b> <button class="xs fold" data-sugf="1">Hide</button></div>${c.map(([v,r])=>`<div class="item"><div class="t"><div>${esc(r.name)}</div><div class="m">${r.bpm} BPM · <span class="key ${keyCls(keyRel(keyOf(lk),r.key.camelot))}">${esc(r.key.camelot)}${keyQ(r)}</span> ${relTag(keyOf(lk),r.key.camelot)} · ${r.lufs} LUFS · ${v<1?'great match':v<2.5?'good match':'ok match'}</div></div>${S.kind==='lab'&&S.songs.length>=3?'':`<button class="sm pri" data-add="${r.id}">${S.kind==='lab'?'+ This lab':'+ Mix'}</button>`}</div>`).join('')}</div>`}
  $('#lib').innerHTML=sug+rows.map(r=>{
    const ok=r.status==='ready',inMix=S.songs.some(s=>s.songId===r.id);
    const meta=ok?`${r.bpm} BPM · ${KEYED===r.id?`<select class="keysel" data-kset="${r.id}" aria-label="Key of ${esc(r.name)}">${KEYLIST.map(([c,n])=>`<option value="${c}" ${c===r.key.camelot?'selected':''}>${c} · ${n}</option>`).join('')}</select>`:`<button class="key keyb ${last?keyCls(keyRel(last,r.key.camelot)):''}" data-kfix="${r.id}" title="${esc(r.key.name)}${last?' · after the last song: '+esc(keyRel(last,r.key.camelot).l):''}${keyQ(r)?' · detection unsure, maybe '+esc((r.key.alt||[]).join(' or ')):''}. Tap to correct the key" aria-label="Key ${esc(r.key.camelot)}${keyQ(r)?', unsure':''}, tap to correct">${esc(r.key.camelot)}${keyQ(r)}${r.key.manual?' ✎':''}</button>${keyQ(r)&&r.key.alt?.length?`<span class="hint kalt"> maybe ${esc(r.key.alt.slice(0,2).join(' / '))}</span>`:''}`} · ${r.lufs} LUFS · ${fmtT(r.dur)}${inMix?' · in mix':''}`:r.status==='error'?'Could not read this file':r.status==='analysing'?'Analysing…':'Waiting to analyse…';
    return `<div class="item ${LSEL.has(r.id)?'on':''}">${ok?`<input type="checkbox" class="lsel" data-lsong="${r.id}" ${LSEL.has(r.id)?'checked':''} aria-label="Select ${esc(r.name)}">`:''}<div class="t">${RENAME===r.id?`<input type="text" class="rnin" data-rnin="${r.id}" value="${esc(r.name)}" aria-label="New name for ${esc(r.name)}">`:`<div class="rn" data-ren="${r.id}" title="Tap to rename">${esc(r.name)}</div>`}${LABPICK&&LABPICK.row===r.id?labPickHtml():''}<div class="m">${meta}</div><div class="catq">${catOf(r)==='waiting'?'<span class="hint" style="margin:0;font-size:11px">Sort into:</span>'+CATS.slice(1).map(([c,l])=>`<button class="catb c-${c}" data-cat="${r.id}:${c}">${l}</button>`).join(''):`<button class="catb c-${catOf(r)}" data-catc="${r.id}" title="Tap to change the category">${(CATS.find(c=>c[0]===catOf(r))||[0,''])[1]} ⌄</button>`}</div></div>${S.kind==='lab'&&S.songs.length>=3?'':`<button class="sm" data-add="${r.id}" ${ok?'':'disabled'}>${S.kind==='lab'?'+ This lab':'+ Mix'}</button>`}<button class="sm" data-lab1="${r.id}" ${ok?'':'disabled'} title="Add this song to a lab transition (your mix is not changed)">🧪 Lab</button>${TAGED===r.id?`<input type="text" class="tagin" data-tset="${r.id}" value="${esc((r.tags||[]).join(', '))}" placeholder="tags, comma separated" style="width:180px">`:`<button class="sm" data-tag="${r.id}" aria-label="Tags for ${esc(r.name)}" title="Tags">🏷${(r.tags||[]).length?' '+esc(r.tags.join(', ')):''}</button>`}<button class="sm" data-del="${r.id}" aria-label="Remove song">✕</button></div>`}).join('')||'<p class="hint">No songs yet. Add MP3, WAV, FLAC, AIFF or M4A files.</p>';
  for(const id of [...LSEL])if(!LIB.has(id))LSEL.delete(id);
  const bar=$('#libSelBar');bar.hidden=!LSEL.size;if(LSEL.size){const sel=[...LSEL].map(id=>LIB.get(id)?.name).filter(Boolean);
    bar.innerHTML=`<b>${LSEL.size} selected</b><span class="hint" style="margin:0;flex:1 1 160px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(sel.join(' · '))}</span>${S.kind==='lab'&&LSEL.size>3-S.songs.length?'':`<button class="sm pri" data-lsadd="1">${S.kind==='lab'?'+ This lab':'+ Mix'}</button>`}${LSEL.size>3?'<span class="hint" style="margin:0">A lab holds up to 3 songs</span>':'<button class="sm" data-lslab="1">🧪 Lab</button>'}<select data-lscat aria-label="Move selected songs to a category" style="width:auto"><option value="">Move to…</option>${CATS.map(([c,l])=>`<option value="${c}">${l}</option>`).join('')}</select><button class="sm" data-lsclean="1">✨ Clean names</button><button class="sm" data-lsall="1">Select all shown</button><button class="sm" data-lsclr="1">Clear</button>${LABPICK&&LABPICK.row==='sel'&&LSEL.size<=3?'<div style="flex-basis:100%">'+labPickHtml()+'</div>':''}`}
}
let LSEL=new Set(),LABPICK=null;
function labPickHtml(){const labs=MIXES.filter(x=>x.kind==='lab').sort((a,b)=>b.t-a.t),need=LABPICK.row==='sel'?LSEL.size:LABPICK.ids.length;
  return `<div class="tools" style="margin-top:6px"><select data-lpick aria-label="Which lab" style="width:auto;max-width:100%"><option value="new">New lab</option>${labs.map(l=>{const n=l.n||0,full=n+need>3;return `<option value="${esc(l.id)}" ${full?'disabled':''}>${esc(l.name)} · ${n} song${n===1?'':'s'}${full?' (full)':''}</option>`}).join('')}</select><button class="sm pri" data-lpgo="1">Add</button><button class="sm" data-lpno="1">Cancel</button></div>`}
async function labPut(ids,target){ids=ids.filter(id=>LIB.get(id)?.status==='ready');if(!ids.length)return;
  if(target==='new')await labNew(true);else if(S.mixId!==target){await flushMix();const str=await dbGet('kv','mix:'+target);if(!str)return toast('That lab transition could not be found.');await loadMix(str)}
  const room=3-S.songs.length,use=ids.slice(0,Math.max(0,room));if(!use.length)return toast('That lab already has 3 songs.');
  snap();use.forEach(id=>addToMix(id,true));fixSel();renderAll();changed();
  const n=S.songs.length;toast('Added '+use.length+' song'+(use.length>1?'s':'')+' to '+S.mixName+'. Your mix is untouched.'+(ids.length>use.length?' A lab holds 3 songs, so '+(ids.length-use.length)+' were left out.':'')+(n<2?' Add one more song.':' Open Transitions to edit it.'))}
function addMany(ids){ids=ids.filter(id=>LIB.get(id)?.status==='ready');if(S.kind==='lab'){const room=3-S.songs.length;if(room<=0)return toast('A lab transition holds 2 or 3 songs. Make a new one for more.');ids=ids.slice(0,room)}
  if(!ids.length)return;snap();ids.forEach(id=>addToMix(id,true));fixSel();renderAll();changed();toast('Added '+ids.length+' song'+(ids.length>1?'s':'')+(S.kind==='lab'?' to the lab.':' to the end of your mix.'))}
$('#libSelBar').addEventListener('change',async e=>{const t=e.target;if(t.dataset.lscat==null||!t.value)return;const n=LSEL.size,c=t.value;await setCat([...LSEL],c);LSEL.clear();renderLib();toast('Moved '+n+' song'+(n>1?'s':'')+' to '+(CATS.find(x=>x[0]===c)||[0,c])[1]+'.')});
$('#libSelBar').onclick=async e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.lsadd){addMany([...LSEL]);LSEL.clear();renderLib();return}
  if(d.lslab){LABPICK=LABPICK&&LABPICK.row==='sel'?null:{row:'sel',ids:[...LSEL]};renderLib();return}
  if(d.lsclean){cleanOpen([...LSEL]);return}
  if(d.lsall){document.querySelectorAll('#lib .lsel').forEach(c=>LSEL.add(c.dataset.lsong));renderLib();return}
  if(d.lsclr){LSEL.clear();LABPICK=null;renderLib();return}
  if(d.lpno){LABPICK=null;renderLib();return}
  if(d.lpgo){const t=b.parentElement.querySelector('[data-lpick]').value,ids=[...LSEL];LABPICK=null;LSEL.clear();await labPut(ids,t);renderLib()}};
$('#lq').oninput=renderLib;
let TAGED=null;['#lbMin','#lbMax'].forEach(q=>$(q).oninput=renderLib);['#lKey','#lTag','#lSort'].forEach(q=>$(q).onchange=renderLib);
$('#lKey').innerHTML='<option value="">Any key</option><option value="fit">Fits the last song</option>'+KEYLIST.map(([c,n])=>`<option value="${c}">${c} · ${n}</option>`).join('');
async function saveTags(inp){const r=LIB.get(inp.dataset.tset);TAGED=null;if(!r)return renderLib();r.tags=[...new Set(inp.value.split(',').map(t=>t.trim()).filter(Boolean))];await dbPut('songs',r);renderLib()}
$('#lib').addEventListener('keydown',e=>{if(!e.target.dataset.rnin)return;e.stopPropagation();if(e.key==='Enter')e.target.blur();if(e.key==='Escape'){RENAME=null;renderLib()}});
$('#lib').addEventListener('focusout',async e=>{const t=e.target;if(!t.dataset||!t.dataset.rnin)return;const id=t.dataset.rnin,r=LIB.get(id),v=t.value.replace(/\s+/g,' ').trim();RENAME=null;if(r&&v&&v!==r.name){await renameSongs({[id]:v});toast('Renamed to '+v+'. Mixes and labs use the new name too.')}else renderLib()});
$('#lib').addEventListener('keydown',e=>{if(!e.target.dataset.tset)return;e.stopPropagation();if(e.key==='Enter')saveTags(e.target);if(e.key==='Escape'){TAGED=null;renderLib()}});
$('#lib').addEventListener('focusout',e=>{if(e.target.dataset&&e.target.dataset.tset&&TAGED)saveTags(e.target)});
$('#lib').addEventListener('change',e=>{const c=e.target.closest('.lsel');if(!c)return;c.checked?LSEL.add(c.dataset.lsong):LSEL.delete(c.dataset.lsong);renderLib()});
$('#lib').addEventListener('change',async e=>{const id=e.target.dataset.kset;if(!id)return;const r=LIB.get(id),c=e.target.value,n=KEYLIST.find(x=>x[0]===c);if(!r||!n)return;
  r.key=Object.assign({},r.key,{camelot:c,name:n[1],manual:true,auto:r.key.auto||r.key.camelot});KEYED=null;await dbPut('songs',r);renderLib();renderAll();toast('Key set to '+c+' ('+n[1]+'). Auto mix and the key badges use it now.')});
$('#lib').onclick=async e=>{
  {const rn=e.target.closest('[data-ren]');if(rn){RENAME=rn.dataset.ren;renderLib();const i=$('#lib .rnin');if(i){i.focus();i.select()}return}}
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.cat){const[id,c]=b.dataset.cat.split(':');await setCat([id],c);toast('Moved '+(LIB.get(id)?.name||'the song')+' to '+(CATS.find(x=>x[0]===c)||[0,c])[1]+'.');return}
  if(b.dataset.catc){const id=b.dataset.catc,r=LIB.get(id);if(!r)return;const order=CATS.map(c=>c[0]);const nx=order[(order.indexOf(catOf(r))+1)%order.length];await setCat([id],nx);return}
  if(b.dataset.tag){TAGED=b.dataset.tag;renderLib();const i=$('#lib .tagin');if(i){i.focus();i.select()}return}
  if(b.dataset.kfix){KEYED=b.dataset.kfix;renderLib();$('#lib .keysel')?.focus();return}
  if(b.dataset.vox){addVox(b.dataset.vox);return}
  if(b.dataset.lab1){const id=b.dataset.lab1;LABPICK=LABPICK&&LABPICK.row===id?null:{row:id,ids:[id]};renderLib();return}
  if(b.dataset.lpno){LABPICK=null;renderLib();return}
  if(b.dataset.lpgo){const t=b.parentElement.querySelector('[data-lpick]').value,ids=LABPICK.ids;LABPICK=null;await labPut(ids,t);renderLib();return}
  if(b.dataset.add){const lab=S.kind==='lab';addToMix(b.dataset.add);if(lab){const n=S.songs.length;toast(n>=2?'Added to the lab. '+(n<3?'Open Transitions to edit it, or add a third song for a triple.':'Open Transitions to edit it.'):'Added to the lab. Add one more song.')}else toast('Added to the end of your mix.')}
  if(b.dataset.del){const id=b.dataset.del;if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='Sure?';setTimeout(()=>{b.dataset.sure='';b.textContent='✕'},3000);return}
    snap();LIB.delete(id);FILES.delete(id);DEC.delete(id);await dbDel('songs',id);await dbDel('files',id);S.songs=S.songs.filter(s=>s.songId!==id);fixSel();renderLib();renderAll();changed()}
};
let INSAT=null; // where the next added song goes (not saved)
function addToMix(id,quiet){
  const r=LIB.get(id);if(!r||r.status!=='ready')return;
  if(S.kind==='lab'&&S.songs.length>=3)return toast('A lab transition holds 2 or 3 songs. Make a new one for more.');
  if(!quiet)snap();
  const k=S.songs.length;const s={uid:uid(),songId:id,name:r.name,bpm:r.bpm,offset:r.offset,inBar:0,entry:0,tlen:16,end:null,lanes:emptyLanes(),loops:[],mute:false,solo:false,vers:[],vcur:-1,tr:{vol:'none',eq:'none',filt:'none',fx:'none',loop:'none'}};
  S.songs.push(s);const ins=INSAT;INSAT=null;
  if(k>0){const prevLen=songEnd(k-1)-start(k-1);s.entry=Math.max(8,Math.floor((prevLen-32)/4)*4);setPreset(k,'open')}
  if(ins!=null&&ins>0&&ins<k)moveSongIdx(k,ins);
  if(!quiet){renderAll();changed()}
}
const TARGET=-9;
function trim(k){if(!S.loud)return 1;const r=recOf(k);if(!r||r.lufs==null||r.lufs<-60)return 1;return Math.max(0.25,Math.min(2,Math.pow(10,(TARGET-r.lufs)/20)))}

// ---------- views ----------
function fixSel(){
  const ids=S.songs.map(s=>s.uid);S.sel=(S.sel||[]).filter(u=>ids.includes(u));
  if(S.sel.length<2){if(S.songs.length>=2){S.sel=[ids[0],ids[1]]}else{S.sel=[];if(S.view==='trans')S.view='arrange'}}
  if(S.pair>=S.sel.length-1)S.pair=0;
}
const selIdx=()=>S.sel.map(u=>S.songs.findIndex(s=>s.uid===u)).filter(k=>k>=0);
const curIn=()=>selIdx()[1+(S.pair||0)];
function trWin(){const k=curIn();if(k==null)return null;const a=start(k);return[a,a+S.songs[k].tlen]}
// ---------- arrange view ----------
const ovc=$('#ov'),oc=ovc.getContext('2d');const ORU=22;
function ovRange(){const end=Math.max(16,mixEnd()+2);if(S.ova==null||S.ovb==null||S.ovb-S.ova<4)return[-1,end];return[S.ova,S.ovb]}
// several songs selected in Arrange (not saved): drag one of them to move them all by the same number of bars
let MSEL=[],MSELON=false;
let GCLIP=null; // copied group of songs (not saved)
function selectAfter(){const base=MSEL.length?Math.min(...MSEL.map(u=>S.songs.findIndex(s=>s.uid===u))):aselK();if(!(base>=0))return toast('Tap a song first, then Select all after.');
  MSEL=S.songs.slice(base).map(s=>s.uid);MSELON=true;S.asel=null;mselUI();drawOv();toast('Selected '+MSEL.length+' songs from '+S.songs[base].name+' to the end. Drag one to move them all.')}
function copyGroup(){const ix=S.songs.map((s,k)=>k).filter(k=>MSEL.includes(S.songs[k].uid));if(!ix.length)return toast('Select some songs first.');const st=starts();
  GCLIP={t0:st[ix[0]],songs:ix.map(k=>({s:JSON.parse(JSON.stringify(S.songs[k])),at:st[k]-st[ix[0]]}))};mselUI();toast('Copied '+ix.length+' song'+(ix.length>1?'s':'')+'. Move the playhead and tap Paste.')}
function pasteGroup(){if(!GCLIP)return;if(S.kind==='lab'&&S.songs.length+GCLIP.songs.length>3)return toast('A lab transition holds up to 3 songs.');snap();const at=Math.max(0,Math.round(livePos()));const st=starts(),abs=S.songs.map((s,k)=>({s,t:st[k],old:true})),map={};
  const add=GCLIP.songs.map(({s:c,at:o})=>{const n=JSON.parse(JSON.stringify(c));map[c.uid]=n.uid=uid();n.lock=false;n.vers=[];n.vcur=-1;return{s:n,t:at+o,old:false}});
  add.forEach(a=>{const u=a.s.outU;a.s.outU=u&&map[u]?map[u]:null});
  const all=abs.concat(add).sort((x,y)=>x.t-y.t||(x.old===y.old?0:x.old?-1:1));if(all[0]&&!all[0].old&&abs.length){/* keep the old first song first */all.splice(all.indexOf(abs[0]),1);all.unshift(abs[0]);abs[0].t=0}
  S.songs=all.map(a=>a.s);S.songs.forEach((s,k)=>{s.entry=k?Math.max(0,all[k].t-all[k-1].t):0});
  add.forEach(a=>{const k=S.songs.indexOf(a.s);if(k>0&&!a.s.outU){genRows(k,genIds(k));for(const q of KEYS){const seen=new Set();a.s.lanes[q]=a.s.lanes[q].filter(p=>{const key=p[0]+':'+p[1];if(seen.has(key))return false;seen.add(key);return true})}}});
  MSEL=add.map(a=>a.s.uid);MSELON=true;S.asel=null;fixSel();mselUI();renderAll();changed();toast('Pasted '+add.length+' song'+(add.length>1?'s':'')+' at bar '+at+'. They are selected, so you can drag them into place.')}
function mselUI(){const b=$('#mselBtn');if(!b)return;{const lt=$('#mlTop');if(lt){lt.hidden=$('#mlBot').hidden=!MSEL.length;$('#mlCnt').textContent=MSEL.length?MSEL.length+' selected':''}}$('#mselCopy').hidden=!MSEL.length;$('#mselPaste').hidden=!GCLIP;b.classList.toggle('on',MSELON);b.textContent=MSELON?(MSEL.length?'✓ '+MSEL.length+' selected · Done':'Tap songs to select · Done'):'☐ Select several';$('#mselClr').hidden=!MSEL.length}
function moveGroup(d){const ix=S.songs.map((s,k)=>k).filter(k=>MSEL.includes(S.songs[k].uid));if(!ix.length||!d)return 0;
  if(ix.some(k=>S.songs[k].lock)){toast('A locked song is selected. Unlock it to move the group.');return 0}
  const st=starts();let lo=-Infinity,hi=Infinity;
  ix.forEach(k=>{lo=Math.max(lo,-st[k]);if(k>0&&!ix.includes(k-1))lo=Math.max(lo,st[k-1]-st[k]);if(k===0)lo=Math.max(lo,0);if(k+1<S.songs.length&&!ix.includes(k+1))hi=Math.min(hi,st[k+1]-st[k])});
  if(ix.includes(0))return 0;d=Math.max(lo,Math.min(hi,d));if(!d)return 0;
  // transitions touching the group: generated rows are rebuilt; custom points on the other song stay with the right song
  const aff=new Set();S.songs.forEach((s,m)=>{if(m>0&&s.tlen>0&&(ix.includes(m)!==ix.includes(outOf(m))))aff.add(m)});
  const info=[...aff].map(m=>({m,ids:genIds(m),o:outOf(m),X:st[m],E:st[m]+S.songs[m].tlen}));info.forEach(q=>clearRows(q.m,q.ids));
  info.forEach(q=>{const M=S.songs[q.m],A=S.songs[q.o],as=st[q.o],sh=ix.includes(q.m)?0:-d,inW=ab=>ab>=q.X-1e-6&&ab<=q.E+1e-6;
    for(const id of TRK.filter(i=>M.tr[i]==='custom')){for(const ln of ROW[id].lanes){A.lanes[ln].forEach(p=>{if(inW(p[0]+as))p[0]+=sh});A.lanes[ln].sort((x,y)=>x[0]-y[0])}if(id==='loop')A.loops.forEach(l=>{if(inW(l.at+as))l.at+=sh})}});
  const abs=st.map((v,k)=>ix.includes(k)?v+d:v);S.songs.forEach((s,k)=>{s.entry=k?Math.max(0,abs[k]-abs[k-1]):0});
  info.forEach(q=>genRows(q.m,q.ids));return d}
const aselK=()=>S.songs.findIndex(s=>s.uid===S.asel);
// slots: each song goes in the first slot whose last song has gone quiet before it starts (so a song that keeps playing keeps its slot)
function songQuietEnd(k){const s=S.songs[k],g=segs(k);if(!g.length)return start(k);let e=g[g.length-1].t1;const v=s.lanes.vol;if(v.length&&v[v.length-1][1]<0.01){let i=v.length-1;while(i>0&&v[i-1][1]<0.01)i--;e=Math.min(e,start(k)+v[i][0])}return e}
// the outgoing song of transition k: the song before it in the list if it is still playing when k comes in,
// otherwise the latest earlier song that is (e.g. song 1 still playing after songs 2 and 3 of a triple drop ended)
function playsAt(j,X){const g=segs(j);if(!g.some(x=>x.t0<=X+1e-6&&x.t1>X+1))return false;const so=start(j),v=S.songs[j].lanes.vol.filter(p=>p[0]+so<X-1e-6);return lv(v,1,X-so)>0.01}
// is song j heard inside transition k's box [X,E]? its own generated points for this transition don't count
function hasAudio(j,X,E,k){if(!segs(j).some(x=>x.t0<E-1e-6&&x.t1>X+1))return false;const so=start(j);let v=S.songs[j].lanes.vol.slice();
  if(k!=null&&outOf(k)===j){const g=genRows(k,genIds(k),true);if(g)for(const[x,y]of g.a.vol){const i=v.findIndex(p=>Math.abs(p[0]-(x-so))<1e-6&&Math.abs(p[1]-y)<1e-6);if(i>=0)v.splice(i,1)}}
  return[0,0.25,0.45].some(f=>lv(v,1,X+(E-X)*f-so)>0.01)}
function pickOut(k){if(!(k>0))return-1;const X=start(k);if(playsAt(k-1,X))return k-1;for(let j=k-2;j>=0;j--)if(playsAt(j,X))return j;return k-1}
function outOf(k){if(!(k>0))return-1;const u=S.songs[k].outU;if(u){const j=S.songs.findIndex(s=>s.uid===u);if(j>=0&&j<k)return j}return k-1}
const insOf=j=>S.songs.map((s,m)=>m).filter(m=>m>0&&S.songs[m].tlen>0&&outOf(m)===j);
// a transition keeps its outgoing song while that song still has audio inside the box; only when it has none
// does it move to the song that is really playing (its generated rows are added there; nothing else is touched)
function syncOuts(){let ch=false;for(let k=1;k<S.songs.length;k++){const B=S.songs[k];if(!(B.tlen>0))continue;const was=outOf(k),X=start(k);
    if(hasAudio(was,X,X+B.tlen,k)){if(B.outU!==S.songs[was].uid)B.outU=S.songs[was].uid;continue}
    const now=pickOut(k);if(now===was||!hasAudio(now,X,X+B.tlen,k)){B.outU=S.songs[was].uid;continue}
    B.outU=S.songs[now].uid;genRows(k,genIds(k));ch=true}
  if(ch&&S.view==='trans'){const ix=selIdx();if(ix.length>=2){const o=outOf(ix[1]);if(o>=0&&ix[0]!==o){S.sel[0]=S.songs[o].uid;S.extra=(S.extra||[]).filter(u=>u!==S.sel[0])}}}
  return ch}
function slots(){const ends=[],of=[];S.songs.forEach((s,k)=>{const st=start(k);let i=ends.findIndex(e=>e<=st+1e-6);if(i<0){i=ends.length;ends.push(0)}of.push(i);ends[i]=songQuietEnd(k)});return{of,n:Math.max(3,ends.length)}}
// during playback only the playhead moves: the rest of the overview is drawn once into OVL and copied each frame
const OVL=document.createElement('canvas'),ovl=OVL.getContext('2d');let OVSIG='',OVW=0,OVH=0;
function drawOv(fromTick){
  if(fromTick&&S.view==='arrange'&&OVSIG&&OVW){const[a,b]=ovRange();if(OVSIG===a+'|'+b+'|'+OVW+'|'+OVH){const dp=window.devicePixelRatio||1;oc.setTransform(1,0,0,1,0,0);oc.drawImage(OVL,0,0);oc.setTransform(dp,0,0,dp,0,0);
    oc.fillStyle='#2fe08a';oc.fillRect((livePos()-a)/(b-a)*OVW-1,0,2,OVH);posText(livePos());return}}
  drawOvFull();
}
function drawOvFull(){if(typeof ovSbU==='function')ovSbU();OVSIG='';
  if(S.view!=='arrange')return;{const want=Math.max(190,ORU+slots().n*56+8);if(Math.abs(ovc.clientHeight-want)>1)ovc.style.height=want+'px'}const w=ovc.clientWidth,h=ovc.clientHeight;if(!w)return;const dp=window.devicePixelRatio||1;if(ovc.width!==Math.round(w*dp)||ovc.height!==Math.round(h*dp)){ovc.width=w*dp;ovc.height=h*dp}oc.setTransform(dp,0,0,dp,0,0);
  oc.fillStyle='#0f1219';oc.fillRect(0,0,w,h);
  const[a,b]=ovRange(),X=t=>(t-a)/(b-a)*w,st=starts(),SL=slots(),lh=(h-ORU-4)/SL.n,sk=aselK();
  const ppb=w/(b-a),bs=[1,2,4,8,16,32,64,128,256].find(v=>v*ppb>=44)||256;oc.font='11px Inter';
  for(let bb=Math.ceil(a/bs)*bs;bb<=b;bb+=bs){const x=X(bb);oc.fillStyle='rgba(255,255,255,.06)';oc.fillRect(x,ORU,1,h-ORU);oc.fillStyle=bb%(bs*4)===0?'#e9edf4':'#8c95a8';oc.fillRect(x,ORU-5,1,5);oc.fillText(String(bb),x+3,14)}
  S.songs.forEach((s,k)=>{const g=segs(k);if(!g.length)return;const y=ORU+SL.of[k]*lh+2,x0=X(g[0].t0),x1=X(g[g.length-1].t1);if(x1<0||x0>w)return;
    oc.fillStyle=COLS[k%3]+'40';rr(oc,x0,y,x1-x0,lh-4,7);oc.fill();
    const sec=secOf(k),sb=sBar(k),rc=recOf(k),mid=y+(lh-4)/2+4,A=(lh-4)/2-9,dpx=(b-a)/w*sb*100;
    for(let x=Math.max(0,Math.floor(x0));x<Math.min(w,x1);x++){const t=a+(x/w)*(b-a),bb=songBarAt(g,t);if(bb==null||!rc||!rc.pf)continue;const sc=s.offset+bb*sb;if(sc<0)continue;
      const i0=Math.floor(sc*100),i1=Math.max(i0+1,Math.floor(sc*100+dpx));let mf=0,ml=0;for(let q=i0;q<i1&&q<rc.pf.length;q++){if(rc.pf[q]>mf)mf=rc.pf[q];if(rc.pl[q]>ml)ml=rc.pl[q]}
      const v=lv(s.lanes.vol,1,t-st[k]);oc.globalAlpha=0.3+0.7*v;oc.fillStyle=COLS[k%3];const hf=Math.min(1,mf*0.9)*A;oc.fillRect(x,mid-hf,1,hf*2);oc.fillStyle='#f3ead8';const hl=Math.min(1,ml*1.3)*A*0.85;oc.fillRect(x,mid-hl,1,hl*2);oc.globalAlpha=1}
    oc.fillStyle='rgba(12,14,19,.55)';
    for(let x=Math.max(0,Math.floor(x0));x<Math.min(w,x1);x+=2){const t=a+(x/w)*(b-a);
      if(SHOWSEC&&sec.length){const bb=songBarAt(g,t);if(bb!=null){const lab=secAt(sec,bb);if(lab){oc.fillStyle=SECC[lab];oc.fillRect(x,y+lh-10,2,5);oc.fillStyle='rgba(12,14,19,.55)'}}}}
    oc.save();oc.beginPath();oc.rect(Math.max(0,x0),y,x1-Math.max(0,x0),lh-4);oc.clip();oc.font='600 12px Inter';const nm=(k+1)+'. '+s.name,nw=oc.measureText(nm).width;oc.fillStyle='rgba(12,14,19,.75)';oc.fillRect(Math.max(0,x0)+4,y+4,nw+8,17);oc.fillStyle=COLS[k%3];oc.fillText(nm,Math.max(0,x0)+8,y+17);oc.restore();
    for(const q of ['vol','low','filt']){const pts=s.lanes[q];if(!pts.length)continue;const L=LN[q],Y=v=>y+5+(1-(v-L.lo)/(L.hi-L.lo))*(lh-18);
      oc.save();oc.beginPath();oc.rect(x0,y,x1-x0,lh-4);oc.clip();oc.strokeStyle=L.c;oc.lineWidth=1.6;oc.beginPath();oc.moveTo(x0,Y(lv(pts,L.d,g[0].t0-st[k])));for(const[px,py]of lanePath(pts))oc.lineTo(X(px+st[k]),Y(py));oc.lineTo(x1,Y(lv(pts,L.d,g[g.length-1].t1-st[k])));oc.stroke();oc.restore()}
    if(MSEL.includes(S.songs[k].uid)){oc.strokeStyle='#ffd166';oc.lineWidth=3;oc.setLineDash([6,4]);rr(oc,x0-2,y-2,x1-x0+4,lh,8);oc.stroke();oc.setLineDash([])}
    if(k===sk){oc.strokeStyle='#fff';oc.lineWidth=2;rr(oc,x0-2,y-2,x1-x0+4,lh,8);oc.stroke();oc.fillStyle='#fff';rr(oc,x0-5,y+lh/2-16,10,28,4);oc.fill();rr(oc,x1-5,y+lh/2-16,10,28,4);oc.fill()}
  });
  S.songs.forEach((s,k)=>{if(!k||!(s.tlen>0))return;const x0=X(st[k]),x1=X(st[k]+s.tlen);if(x1<0||x0>w)return;oc.fillStyle='rgba(255,255,255,.07)';rr(oc,x0,ORU,x1-x0,h-ORU-2,7);oc.fill();oc.strokeStyle='rgba(255,255,255,.75)';oc.lineWidth=1.5;oc.stroke();
    if(x1-x0>44){oc.fillStyle='#e9edf4';oc.font='700 11px Inter';const t=s.tlen+' bars',tw=oc.measureText(t).width;oc.fillText(t,(x0+x1-tw)/2,h-8)}});
  (S.marks||[]).forEach(m=>{const x=X(m.at);if(x<-2||x>w+2)return;oc.fillStyle='#ffd166';oc.fillRect(x,0,2,h);oc.beginPath();oc.moveTo(x+2,0);oc.lineTo(x+12,5);oc.lineTo(x+2,10);oc.fill();oc.font='600 10px Inter';oc.fillText(m.text.slice(0,18),x+14,ORU-4)});
  (S.vox||[]).forEach(v=>{const x0=X(v.at),x1=X(v.at+voxBars(v));if(x1<0||x0>w)return;oc.fillStyle='rgba(255,92,170,.35)';oc.fillRect(x0,h-12,x1-x0,9);oc.fillStyle='#ff5caa';oc.fillRect(x0,h-12,2,9);oc.font='600 10px Inter';oc.fillText((v.loopLen?'⟳ ':'🎤 ')+v.name.slice(0,22),x0+4,h-15)});
  if(S.showE){const step=Math.max(0.5,(b-a)/w*4),pts=[];let mx=0;for(let t=Math.max(0,a);t<=Math.min(b,mixEnd());t+=step){const v=mixEnergy(t);pts.push([t,v]);mx=Math.max(mx,v)}
    if(pts.length>1&&mx>0){oc.strokeStyle='rgba(255,255,255,.85)';oc.lineWidth=2;oc.beginPath();pts.forEach(([t,v],i)=>{const x=X(t),y=h-6-(v/mx)*(h-ORU-14);i?oc.lineTo(x,y):oc.moveTo(x,y)});oc.stroke();oc.fillStyle='#fff';oc.font='600 11px Inter';oc.fillText('energy',6,ORU+12)}}
  if(OVL.width!==ovc.width||OVL.height!==ovc.height){OVL.width=ovc.width;OVL.height=ovc.height}ovl.clearRect(0,0,OVL.width,OVL.height);ovl.drawImage(ovc,0,0);OVSIG=a+'|'+b+'|'+w+'|'+h;OVW=w;OVH=h;
  oc.fillStyle='#2fe08a';oc.fillRect(X(livePos())-1,0,2,h);
  posText(livePos());aTools();
}
function rr(c,x,y,w,h,r){r=Math.min(r,Math.abs(w)/2,h/2);c.beginPath();c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath()}
let od=null;
const ovLocal=e=>{const r=ovc.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top,r.width,r.height]};
ovc.addEventListener('pointerdown',e=>{
  ovc.setPointerCapture(e.pointerId);const[x,y,w,h]=ovLocal(e),[a,b]=ovRange(),t=a+x/w*(b-a),SL=slots(),lh=(h-ORU-4)/SL.n,X=tt=>(tt-a)/(b-a)*w;
  const phx=X(livePos());
  if(Math.abs(x-phx)<12||y<ORU){od={head:true,a,b,w};seekTo(looseT(t,a,b,w),true);return}
  const row=Math.max(0,Math.min(SL.n-1,Math.floor((y-ORU)/lh)));let k=-1;
  S.songs.forEach((s,i)=>{if(SL.of[i]!==row)return;const g=segs(i);if(!g.length)return;if(x>=X(g[0].t0)-12&&x<=X(g[g.length-1].t1)+12)k=(k<0||S.songs[i].uid===S.asel)?i:k});
  const tb=S.songs.findIndex((s,i)=>i>0&&s.tlen>0&&t>=start(i)&&t<=start(i)+s.tlen);
  if(k<0){od={empty:true,x0:x,t,tb,w,a,b};return}

  const g=segs(k),x0=X(g[0].t0),x1=X(g[g.length-1].t1),s=S.songs[k];
  const isSel=s.uid===S.asel;
  if(isSel&&Math.abs(x-x0)<14){snap();if(k>0)clearRows(k,genIds(k));od={trimL:true,k,t0:t,done:0,w,a,b};return}
  if(isSel&&Math.abs(x-x1)<14){snap();od={trimR:true,k,t0:t,end0:songEnd(k)-start(k),w,a,b};return}
  od={body:true,k,x0:x,t0:t,e0:s.entry,tb,w,a,b,multi:MSELON||e.shiftKey||e.ctrlKey||e.metaKey,mod:e.shiftKey||e.ctrlKey||e.metaKey};
});
ovc.addEventListener('pointermove',e=>{if(!od)return;const[x]=ovLocal(e),t=od.a+x/od.w*(od.b-od.a),q=snapQ(e,1),d=q?Math.round((t-(od.t0??t))/q)*q:+(t-(od.t0??t)).toFixed(4);
  if(od.head){seekTo(looseT(t,od.a,od.b,od.w),true);return}
  if(od.empty){const dx=x-od.x0;if(Math.abs(dx)>6||od.pan){od.pan=true;const ww=od.b-od.a;S.ova=od.a-dx/od.w*ww;S.ovb=S.ova+ww;drawOv()}return}
  if(od.ruler){const dx=x-od.x0;if(Math.abs(dx)>6||od.pan){od.pan=true;const ww=od.b-od.a;S.ova=od.a-dx/od.w*ww;S.ovb=S.ova+ww;drawOv()}return}
  if(od.trimL){const got=trimStart(od.k,d-od.done);od.done+=got;drawOv();toast(S.songs[od.k].name+' now starts from its bar '+(+S.songs[od.k].inBar.toFixed(2)));return}
  if(od.trimR){const s=S.songs[od.k];s.end=Math.max(4,od.end0+d);drawOv();toast(s.name+' ends after '+(+s.end.toFixed(2))+' bars');return}
  if(od.body&&od.multi&&MSEL.includes(S.songs[od.k].uid)){if(!od.move&&Math.abs(x-od.x0)>6){od.move=true;snap();od.gd=0;od.g0=JSON.stringify(S.songs)}
    if(od.move){const want=d;if(want!==od.gd){S.songs=JSON.parse(od.g0);const got=moveGroup(want);od.gd=want;drawOv();toast('Moved '+MSEL.length+' songs by '+(got>0?'+':'')+got+' bars')}}return}
  if(od.body){if(!od.move&&Math.abs(x-od.x0)>6){if(od.k===0)return;od.move=true;snap()}
    if(od.move){const tgt=Math.max(0,od.e0+d),B=S.songs[od.k];if(tgt!==B.entry)boxEdit(od.k,B=>{B.entry=tgt},true);drawOv();toast(B.name+' comes in at bar '+start(od.k))}}
});
const oup=e=>{if(!od)return;const o=od;od=null;
  if(o.head){const[x]=ovLocal(e);seekTo(looseT(o.a+x/o.w*(o.b-o.a),o.a,o.b,o.w));return}
  if(o.empty&&o.pan)return;
  if(o.trimL){if(o.k>0)genRows(o.k,genIds(o.k));changed();return}
  if(o.trimR){changed();return}
  if(o.body&&o.move){changed();return}
  if(o.body||o.empty){
    if(o.tb>0&&(o.empty||o.body)){const[x]=ovLocal(e),t=o.a+x/o.w*(o.b-o.a);if(t>=start(o.tb)&&t<=start(o.tb)+S.songs[o.tb].tlen&&o.body&&S.songs[o.k].uid===S.asel){openTrans(o.tb);return}}
    if(o.body&&o.multi){const u=S.songs[o.k].uid;if(!MSELON){MSELON=true;if(S.asel&&S.asel!==u&&!MSEL.includes(S.asel))MSEL.push(S.asel)}S.asel=null;MSEL=MSEL.includes(u)?MSEL.filter(x=>x!==u):MSEL.concat(u);if(!MSEL.length)MSELON=false;mselUI();drawOv();return}
    if(o.body){S.asel=S.songs[o.k].uid;drawOv();toast('Selected '+S.songs[o.k].name+'. Drag its white edges to trim, or tap a box to edit that transition.')}
    else{S.asel=null;seekTo(looseT(o.t,o.a,o.b,o.w))}}
};
ovc.addEventListener('pointerup',oup);ovc.addEventListener('pointercancel',oup);
ovc.addEventListener('wheel',e=>{e.preventDefault();const[x,,w]=ovLocal(e),[a,b]=ovRange(),c=a+x/w*(b-a);if(e.ctrlKey||Math.abs(e.deltaY)>Math.abs(e.deltaX)){const f=Math.exp(e.deltaY*0.002),nw=Math.max(8,(b-a)*f),r=(c-a)/(b-a);S.ova=c-r*nw;S.ovb=S.ova+nw}else{const ww=b-a;S.ova=a+e.deltaX/w*ww;S.ovb=S.ova+ww}drawOv()},{passive:false});
new ResizeObserver(()=>drawOv()).observe(ovc);
const ovZoom=f=>{const[a,b]=ovRange(),c=S.asel&&aselK()>=0?start(aselK()):(a+b)/2,nw=Math.max(8,(b-a)*f),r=Math.max(0,Math.min(1,(c-a)/(b-a)));S.ova=c-r*nw;S.ovb=S.ova+nw;drawOv()};
$('#ovZi').onclick=()=>ovZoom(0.6);$('#ovZo').onclick=()=>ovZoom(1/0.6);$('#ovFit').onclick=()=>{S.ova=S.ovb=null;drawOv()};
// snap to a bar line only when within a few pixels of it, else move freely by quarter beats
function looseT(t,a,b,w){const ppb=w/(b-a),bar=Math.round(t);const q=Math.abs(t-bar)*ppb<Math.min(7,ppb*0.2)?bar:Math.round(t*16)/16;return Math.max(0,q)}
function trimStart(k,diff){const s=S.songs[k],lo=Math.min(0,s.inBar);if(s.inBar+diff<lo)diff=lo-s.inBar;const len=songEnd(k)-start(k);if(diff>len-4)diff=Math.max(0,len-4);if(!diff)return 0;
  s.inBar+=diff;for(const q of KEYS)s.lanes[q].forEach(p=>{p[0]-=diff});s.loops.forEach(l=>{l.at-=diff});if(s.end!=null)s.end-=diff;
  if(k>0)s.entry+=diff;if(S.songs[k+1])S.songs[k+1].entry-=diff;return diff}
function splitAt(k,p){if(S.kind==='lab'&&S.songs.length>=3){toast('A lab transition holds up to 3 songs, so it cannot be split.');return null}
  const s=S.songs[k],rel=Math.round((p-start(k))*4)/4,sb=songBarAt(segs(k),p);
  if(sb==null||rel<2||songEnd(k)-p<2)return toast('Move the playhead inside the selected song first, at least 2 bars from its ends.');
  snap();const n=JSON.parse(JSON.stringify(s));n.uid=uid();n.inBar=sb;n.entry=rel;n.tlen=0;n.split=true;n.vers=[];n.vcur=-1;n.tr={vol:'none',eq:'none',filt:'none',fx:'none',loop:'none'};
  for(const q of KEYS){const pts=s.lanes[q];if(!pts.length){n.lanes[q]=[];continue}const v=lv(pts,LN[q].d,rel);n.lanes[q]=[[0,v],...pts.filter(x=>x[0]>rel).map(x=>[x[0]-rel,x[1]])];s.lanes[q]=pts.filter(x=>x[0]<=rel)}
  n.loops=s.loops.filter(l=>l.at>=rel).map(l=>({at:l.at-rel,pat:l.pat,after:l.after}));s.loops=s.loops.filter(l=>l.at<rel);
  n.end=s.end!=null?s.end-rel:null;s.end=rel;
  // the new part goes after every song that already started before it; nobody moves in the mix
  S.songs.forEach((x,j)=>{if(j>0&&x.tlen>0&&!x.outU)x.outU=S.songs[outOf(j)].uid});
  const abs=starts(),P0=abs[k]+rel;let at=k+1;while(at<S.songs.length&&abs[at]<=P0+1e-6)at++;
  const order=S.songs.slice();order.splice(at,0,n);const T=abs.slice();T.splice(at,0,P0);S.songs=order;S.songs.forEach((x,j)=>{x.entry=j?T[j]-T[j-1]:0});S.asel=n.uid;renderAll();changed();toast('Split '+s.name+' in two. Each part can be moved, trimmed or removed.');
}
function playAll(){if(tour){stop();return}const list=S.songs.map((x,k)=>k).filter(k=>k>0&&S.songs[k].tlen>0).map(k=>[Math.max(0,start(k)-8),start(k)+S.songs[k].tlen+8]);
  if(!list.length)return toast('Add at least two songs to the mix first.');if(live)stop(true);tour={list,i:0};S.play=list[0][0];$('#playAll').textContent='■ Stop';$('#tourPrev').hidden=$('#tourNext').hidden=false;toast('Transition 1 of '+list.length+'. Each plays with 8 bars either side.');play()}
$('#playAll').onclick=playAll;
function tourGo(d){if(!tour)return;tour.i=Math.max(0,Math.min(tour.list.length-1,tour.i+d));stop(true);S.play=tour.list[tour.i][0];toast('Transition '+(tour.i+1)+' of '+tour.list.length);play()}
$('#tourPrev').onclick=()=>tourGo(-1);$('#tourNext').onclick=()=>tourGo(1);
function aTools(){const k=aselK();['#aSplit','#aTrim','#aDrop','#aRm'].forEach(q=>$(q).disabled=k<0);if(k>=0)$('#aTrim').textContent=k<S.songs.length-1?'Trim end to the next transition':'Trim end at playhead'}
$('#aSplit').onclick=()=>{const k=aselK();if(k>=0)splitAt(k,livePos())};
$('#aTrim').onclick=()=>{const k=aselK();if(k<0)return;const s=S.songs[k];const e=k<S.songs.length-1?start(k+1)+S.songs[k+1].tlen-start(k):livePos()-start(k);if(!(e>=4))return toast('Move the playhead inside the song first.');snap();s.end=Math.round(e*4)/4;changed();toast(s.name+' now ends after '+s.end+' bars.')};
$('#aDrop').onclick=()=>{const k=aselK();if(k<0)return;const t=dropAt(k);if(t==null)return toast('No drop found in '+S.songs[k].name+'.');seekTo(t);toast('Playhead on the first drop of '+S.songs[k].name+'.')};
$('#aRm').onclick=()=>{const k=aselK();if(k<0)return;const b=$('#aRm');if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='Tap again to remove';setTimeout(()=>{b.dataset.sure='';b.textContent='Remove'},2500);return}
  b.dataset.sure='';b.textContent='Remove';snap();reorder(()=>S.songs.splice(k,1));S.asel=null;fixSel();renderAll();changed()};

// ---------- sections (colour coding) ----------
const SECC={intro:'#8c95a8',build:'#ffd166',drop:'#ff5d5d',break:'#5aa9ff',outro:'#8c95a8'};
const SECN={intro:'Intro',build:'Build-up',drop:'Drop',break:'Breakdown',outro:'Outro'};
const SECO=['intro','build','drop','break','outro'];
const SECC_={};
// labels per half bar of the song's own grid: index = floor(bar*2)
function secOf(k){
  const r=recOf(k),s=S.songs[k];if(!r||!r.pl||!r.dur)return[];
  const key=r.id+'@'+s.bpm+'@'+s.offset+'@'+JSON.stringify(r.secOv2||{});if(SECC_[r.id]&&SECC_[r.id].key===key)return SECC_[r.id].lab;
  const hb=120/s.bpm,n=Math.floor((r.dur-s.offset)/hb),Lo=[],Fu=[];
  for(let i=0;i<n;i++){const i0=Math.max(0,Math.floor((s.offset+i*hb)*100)),i1=Math.min(r.pl.length,Math.floor((s.offset+(i+1)*hb)*100));let m=0,f=0;for(let q=i0;q<i1;q++){m+=r.pl[q];f+=r.pf[q]}const c=Math.max(1,i1-i0);Lo.push(m/c);Fu.push(f/c)}
  const pct=(a,q)=>{const x=[...a].sort((u,v)=>u-v);return x[Math.floor(q*(x.length-1))]||1e-6};
  const sm=Lo.map((v,i)=>(Lo[i-1]??v)*0.25+v*0.5+(Lo[i+1]??v)*0.25),thr=0.55*pct(sm,0.9),fth=0.55*pct(Fu,0.9);
  let hi=sm.map(v=>v>=thr);
  // drop runs shorter than one bar (2 halves) into their neighbours
  for(let pass=0;pass<2;pass++){let i=0;while(i<hi.length){let j=i;while(j<hi.length&&hi[j]===hi[i])j++;if(j-i<2&&i>0&&j<hi.length)for(let q=i;q<j;q++)hi[q]=!hi[q];i=j}}
  const f=hi.indexOf(true),l=hi.lastIndexOf(true),lab=new Array(n);
  for(let i=0;i<n;i++){if(hi[i]){lab[i]='drop';continue}lab[i]=f<0||i<f?'intro':i>l?'outro':'break'}
  // the loud part of a quiet stretch right before a drop is the build-up (up to 8 bars)
  for(let i=0;i<n;i++){if(lab[i]==='drop'&&i>0&&lab[i-1]!=='drop'){let j=i-1;while(j>=0&&j>=i-16&&lab[j]!=='drop'&&Fu[j]>=fth)lab[j--]='build'}}
  for(const[ix,v]of Object.entries(r.secOv2||{}))if(lab[+ix]!==undefined)lab[+ix]=v;
  SECC_[r.id]={key,lab};return lab;
}
const secAt=(lab,bar)=>lab[Math.floor(bar*2)];
function cycleSec(k,bar){const r=recOf(k);if(!r)return;const lab=secOf(k),i=Math.floor(bar*2);if(lab[i]==null)return;const cur=lab[i],nx=SECO[(SECO.indexOf(cur)+1)%SECO.length];
  let a=i,b=i;while(a>0&&lab[a-1]===cur)a--;while(b<lab.length-1&&lab[b+1]===cur)b++;
  const ov=Object.assign({},r.secOv2||{});for(let q=a;q<=b;q++)ov[q]=nx;r.secOv2=ov;if(!r.demo)dbPut('songs',r);
  toast('Bars '+(+(a/2+1).toFixed(1))+'–'+(+((b+1)/2).toFixed(1))+' of '+S.songs[k].name+' marked as '+SECN[nx]+'. Tap again to change.')}
function dropAt(k){const s=S.songs[k],lab=secOf(k);for(let i=0;i<lab.length;i++){if(lab[i]!=='drop'||(i>0&&lab[i-1]==='drop'))continue;const b=i/2;if(b<s.inBar)continue;return start(k)+(b-s.inBar)}return null}
function renderArr(){syncOuts();
  const st=starts();
  $('#mixTitle').textContent=S.songs.length?`Your mix · ${S.songs.length} songs · ${fmtT(mixEnd()*spb())}`:'Your mix';
  const parts=[];
  S.songs.forEach((s,k)=>{
    const r=recOf(k);
    if(k>0&&s.split&&!(s.tlen>0)){const po=pickOut(k),trip=k+1<S.songs.length&&po!==k-1&&st[k+1]<songQuietEnd(po)-0.5&&st[k+1]<songQuietEnd(k)-0.5;
      parts.push(`<div class="chips" style="margin-left:28px"><span class="hint" style="margin:0">✂ Split, plays straight on</span><button class="chip" data-tr="${k}">⇄ Make it a transition</button>${trip?`<button class="chip" data-tri="${k}">⇶ Triple drop</button>`:''}<button class="chip ${INSAT===k?'on':''}" data-ins="${k}">${INSAT===k?'✕ Cancel insert':'+ Insert here'}</button></div>`)}
    else if(k>0){const ka=keyOf(outOf(k)),kb=keyOf(k),v=s.vcur>=0&&s.vers[s.vcur]?' · '+esc(s.vers[s.vcur].name):'';
      const trip=k+1<S.songs.length&&st[k+1]<songQuietEnd(outOf(k))-0.5&&st[k+1]<songQuietEnd(k)-0.5;
      parts.push(`<div class="chips" style="margin-left:28px"><button class="chip" data-tr="${k}">⇄ ${s.lmode==='drops'?'Lined-up drops':(s.mypre&&MYP.find(m=>m.id===s.mypre)?'★ '+esc(MYP.find(m=>m.id===s.mypre).name):(PRESETS.find(p=>p[0]===presetOf(s.tr))||[0,'Custom'])[1])} · ${s.tlen} bars · ${outOf(k)!==k-1?'from song '+(outOf(k)+1)+' · ':''}${ka&&kb?relTag(ka,kb):''}${v}${s.rate?' · '+'★'.repeat(s.rate):''}</button>${trip?`<button class="chip" data-tri="${k}">⇶ Triple drop</button>`:''}<button class="chip ${INSAT===k?'on':''}" data-ins="${k}">${INSAT===k?'✕ Cancel insert':'+ Insert here'}</button></div>`)}
    parts.push(`<div class="item mrow${MSEL.includes(s.uid)?' msel':''}" style="--sc:${COLS[k%3]}" data-k="${k}"><span class="handle" data-h="${k}" aria-label="Drag to reorder">≡</span><div class="t"><div>${k+1}. ${RENAME==='m'+k?`<input type="text" class="rnin" data-mrnin="${k}" value="${esc(s.name)}" aria-label="New name for ${esc(s.name)}">`:`<span class="rn" data-mren="${k}" title="Tap to rename">${esc(s.name)}</span>`}</div><div class="m">${fmtT(st[k]*spb())} · ${s.bpm} BPM · <span class="key">${esc(keyOf(k)||'?')}${S.songs[k].semi?' ('+(S.songs[k].semi>0?'+':'')+S.songs[k].semi+')':''}</span>${s.mute?' · muted':''}</div></div><label class="mvol" title="Song volume (dB)"><input type="range" min="-24" max="6" step="0.5" value="${s.gainDb||0}" data-gv="${k}" aria-label="Volume of ${esc(s.name)}"><span data-gl="${k}">${(s.gainDb||0)>0?"+":""}${s.gainDb||0} dB</span></label><button class="xs ${s.lock?'on':''}" data-lock="${k}" aria-label="${s.lock?'Unlock':'Lock'} the position of ${esc(s.name)}" title="Lock its place in the mix">${s.lock?'🔒':'🔓'}</button><button class="xs ${s.mute?'on':''}" data-ms="mute" data-msk="${k}" aria-label="Mute ${esc(s.name)}">M</button><button class="xs ${s.solo?'on':''}" data-ms="solo" data-msk="${k}" aria-label="Solo ${esc(s.name)}">S</button><button class="xs" data-up="${k}" aria-label="Move up" ${k?'':'disabled'}>↑</button><button class="xs" data-dn="${k}" aria-label="Move down" ${k<S.songs.length-1?'':'disabled'}>↓</button><button class="xs" data-rm="${k}" aria-label="Remove from mix">✕</button></div>`);
  });
  $('#mixlist').innerHTML=parts.join('')||'<p class="hint">Your mix is empty. Add songs from Your songs below.</p>';
}
// each transition is remembered by its song pair, so going back to an earlier order brings it back (per mix)
const pairKey=k=>S.songs[k-1].uid+'>'+S.songs[k].uid;
function memoAll(){S.trMem=S.trMem||{};for(let k=1;k<S.songs.length;k++){const B=S.songs[k];if(!(B.tlen>0))continue;S.trMem[pairKey(k)]=JSON.parse(JSON.stringify({d:trData(k),customSave:B.customSave||null,dropSave:B.dropSave||null,vers:B.vers||[],vcur:B.vcur??-1,dpick:B.dpick||null}))}}
function reorder(fn,mv){
  if(mv&&reorderKeep(fn,mv))return;
  memoAll();for(let k=1;k<S.songs.length;k++)if(S.songs[k].tlen>0)clearRows(k,TRK);
  fn();if(S.songs[0])S.songs[0].entry=0;
  for(let k=1;k<S.songs.length;k++){const B=S.songs[k];if(B.split&&S.songs[k-1].songId===B.songId&&!(B.tlen>0))continue;const m=S.trMem[pairKey(k)];
    if(m){trApply(k,JSON.parse(JSON.stringify(m.d)));B.customSave=m.customSave;B.dropSave=m.dropSave;B.vers=m.vers;B.vcur=m.vcur;B.dpick=m.dpick;continue}
    const pl=songEnd(k-1)-start(k-1);B.entry=Math.max(8,Math.floor((pl-32)/4)*4);B.tlen=B.tlen>0?B.tlen:16;B.split=false;B.customSave=B.dropSave=B.dpick=null;B.vers=[];B.vcur=-1;B.lmode=null;
    B.tr={vol:'none',eq:'none',filt:'none',fx:'none',loop:'none'};setPreset(k,'open')}
}
// ---------- auto mix: order by key, BPM and energy, then set up every transition ----------
function dropRuns(k){const l=secOf(k),o=[];let i=0;while(i<l.length){if(l[i]!=='drop'){i++;continue}let j=i;
    while(j<l.length){if(l[j]==='drop'){j++;continue}let g=j;while(g<l.length&&l[g]!=='drop')g++;if(g<l.length&&g-j<4){j=g;continue}break}
    if(j-i>=16)o.push([i/2,j/2]);i=j}return o}
function pairCost(ra,rb){const ka=ra?.key?.camelot,kb=rb?.key?.camelot;let c=0;
  if(ka&&kb){if(!keyOk(ka,kb)){const na=camNum(ka),nb=camNum(kb),d=Math.min((na-nb+12)%12,(nb-na+12)%12);c+=d<=2&&ka.slice(-1)===kb.slice(-1)?1.5:3}}else c+=1;
  c+=Math.abs((ra?.bpm||174)-(rb?.bpm||174))*0.4;
  if(ra?.lufs!=null&&rb?.lufs!=null){const d=rb.lufs-ra.lufs;c+=d<-1?(-d-1)*0.3:0}return c}
function topOrders(recs,N){const n=recs.length;if(n<3)return[recs.map((_,i)=>i)];const C=recs.map(a=>recs.map(b=>pairCost(a,b)));
  const tot=o=>o.reduce((t,v,i)=>i?t+C[o[i-1]][v]:t,0)+(recs[o[0]]?.lufs??0)*0.02;const all=[];
  if(n<=8){const perm=(o,left)=>{if(!left.length){all.push([tot(o),o.slice()]);return}left.forEach((v,i)=>{o.push(v);perm(o,left.filter((_,j)=>j!==i));o.pop()})};perm([],recs.map((_,i)=>i))}
  else for(let s0=0;s0<n;s0++)for(let tryN=0;tryN<4;tryN++){const o=[s0],used=new Set(o);while(o.length<n){const c=[];for(let j=0;j<n;j++)if(!used.has(j))c.push([C[o[o.length-1]][j],j]);c.sort((a,b)=>a[0]-b[0]);const pick=c[Math.min(c.length-1,tryN&&Math.random()<0.3?1:0)][1];o.push(pick);used.add(pick)}all.push([tot(o),o])}
  all.sort((a,b)=>a[0]-b[0]);const out=[],need=Math.max(2,Math.ceil(n/3));
  for(const[,o]of all){if(out.every(q=>q.filter((v,i)=>v!==o[i]).length>=need))out.push(o);if(out.length>=(N||1))break}
  return out}
function bestOrder(recs){return topOrders(recs,1)[0]}
// where a song's sound really ends (in its bars), ignoring a quiet fade or silent tail
function audEnd(k){const r=recOf(k),s=S.songs[k];if(!r||!r.pf)return songBars(k);const f=r.pf,x=[...f].sort((u,v)=>u-v),thr=0.02*(x[Math.floor(0.9*(x.length-1))]||0);
  let i=f.length-1;while(i>0&&f[i]<thr)i--;return Math.max(0,(i/100-s.offset)/sBar(k))}
function autoPair(k){const A=S.songs[k-1],B=S.songs[k],ra=dropRuns(k-1),rb=dropRuns(k),pl=Math.min(songEnd(k-1)-start(k-1),audEnd(k-1)-A.inBar);
  // the next song starts as the outgoing song's last drop ends, and its intro runs until its own first drop
  const dB=rb.length?rb[0][0]:16,L=LADDER.find(v=>v>=Math.min(32,Math.max(8,dB)))||16;
  let e=ra.length?ra[ra.length-1][1]-A.inBar:pl-32;e=Math.max(8,Math.floor(Math.min(e,pl-L)/4)*4);
  B.inBar=0;B.entry=e;B.tlen=L;B.split=false;B.customSave=B.dropSave=B.dpick=null;B.vers=[];B.vcur=-1;B.lmode=null;
  B.tr={vol:'none',eq:'none',filt:'none',fx:'none',loop:'none'};setPreset(k,'auto')}
// double-drop style: line up the outgoing song's last big drop with the next song's first (keys must match)
function autoDouble(k){if(!keyOk(keyOf(k-1),keyOf(k)))return false;const n=mainDrops(k-1).length;
  for(let ia=n-1;ia>=0;ia--){const B=S.songs[k],keep=JSON.stringify(B);if(lineUpDrops(ia,null,k,true)===true){B.dpick.on=false;return true}Object.assign(B,JSON.parse(keep))}return false}
function autoMix(reord){if(S.songs.length<2)return toast('Add at least two songs first.');
  if(S.songs.some(s=>s.split))return toast('Auto mix skips mixes with split songs. Remove the split parts first.');
  if(S.songs.some((s,k)=>!recOf(k)))return toast('Wait until every song has finished analysing.');
  snap();memoAll();for(let k=1;k<S.songs.length;k++)if(S.songs[k].tlen>0)clearRows(k,TRK);
  const dbl=$('#autoStyle').value==='double';let nd=0,clash=0;
  const build=ord=>{if(ord)S.songs=ord.map(i=>S.songs[i]);S.songs[0].entry=0;S.songs[0].inBar=S.songs[0].inBar||0;nd=0;for(let k=1;k<S.songs.length;k++){autoPair(k);if(dbl&&autoDouble(k))nd++}
    clash=0;for(let k=1;k<S.songs.length;k++)if(!keyOk(keyOf(k-1),keyOf(k)))clash++};
  AUTOV=[];if(reord){const base=JSON.stringify(S.songs),ords=topOrders(S.songs.map((_,k)=>Object.assign({},recOf(k),{key:{camelot:keyOf(k)}})),3);
    ords.slice().reverse().forEach((o,i)=>{S.songs=JSON.parse(base);build(o);AUTOV.unshift({songs:JSON.stringify(S.songs),clash,nd})})}
  else build(null);AUTOI=0;autoVUI();
  fixSel();renderAll();changed();toast((reord?'Songs sorted and ':'')+(S.songs.length-1)+' transitions set up'+(dbl?' · '+nd+' double drop'+(nd===1?'':'s'):'')+(clash?' · '+clash+' key clash'+(clash>1?'es':'')+' (echo out used)':' · all keys match')+'. Undo brings back your old mix.')}
$('#autoMix').onclick=()=>autoMix($('#autoMode').value==='all');
// auto mix versions: up to 3 different song orders to compare
let AUTOV=[],AUTOI=0;
function autoVUI(){const el=$('#autoVers');if(!el)return;el.hidden=AUTOV.length<2;el.innerHTML=AUTOV.length<2?'':'<span class="hint" style="margin:0">Auto mix versions</span>'+AUTOV.map((v,i)=>`<button class="sm ${i===AUTOI?'on':''}" data-av="${i}">${i+1}${v.clash?' · '+v.clash+' clash'+(v.clash>1?'es':''):' · keys match'}</button>`).join('')}
$('#autoVers').onclick=e=>{const b=e.target.closest('[data-av]');if(!b)return;const i=+b.dataset.av;if(i===AUTOI)return;snap();S.songs=JSON.parse(AUTOV[i].songs);AUTOI=i;autoVUI();fixSel();renderAll();changed();toast('Auto mix version '+(i+1)+': '+S.songs.map(s=>s.name.slice(0,14)).join(' → '))};
function moveSongIdx(a,b){if(a===b||b<0||b>=S.songs.length)return;reorder(()=>{const[s]=S.songs.splice(a,1);S.songs.splice(b,0,s)},S.kind==='lab'?null:S.songs[a].uid)}
// move one song; everything else keeps its place in the mix (and its transitions). Falls back to the old way if the order can't allow it
function reorderKeep(fn,mv){const abs=Object.fromEntries(S.songs.map((s,k)=>[s.uid,start(k)]));const snapS=JSON.stringify(S.songs);
  memoAll();const k0=S.songs.findIndex(s=>s.uid===mv);if(k0>0&&S.songs[k0].tlen>0)clearRows(k0,genIds(k0));
  S.songs.forEach(s=>{if(s.outU===mv)s.outU=null});fn();const k=S.songs.findIndex(s=>s.uid===mv),M=S.songs[k];
  let prev=0,ok=true;const want=S.songs.map((s,i)=>{if(s.uid===mv)return null;const a=abs[s.uid];if(a<prev-1e-6)ok=false;prev=a;return a});
  if(!ok){S.songs=JSON.parse(snapS);return false}
  const nextKept=want.slice(k+1).find(v=>v!=null);let mt;
  if(k===0)mt=0;else{const pl=songEnd(k-1)-start(k-1);mt=want[k-1]+Math.max(8,Math.floor((pl-32)/4)*4);if(nextKept!=null)mt=Math.min(mt,nextKept);mt=Math.max(want[k-1],mt)}
  want[k]=mt;if(k===0&&want[1]!=null){if(want[1]<0)return false;const ml=songEnd(0)-start(0),sp=Math.max(8,Math.floor((ml-32)/4)*4),base=want[1];for(let i=1;i<want.length;i++)want[i]=want[i]-base+sp}
  S.songs.forEach((s,i)=>{s.entry=i?Math.max(0,want[i]-want[i-1]):0});
  if(k>0){M.outU=null;const m=S.trMem[pairKey(k)];if(m&&m.d){const d=JSON.parse(JSON.stringify(m.d));d.entry=M.entry;trApply(k,d)}else{M.tlen=M.tlen>0?M.tlen:16;M.split=false;M.customSave=M.dropSave=M.dpick=null;M.vers=[];M.vcur=-1;M.lmode=null;M.tr={vol:'none',eq:'none',filt:'none',fx:'none',loop:'none'};setPreset(k,'open')}}
  return true}
$('#mixlist').addEventListener('click',e=>{
  {const rn=e.target.closest('[data-mren]');if(rn){RENAME='m'+rn.dataset.mren;renderAll();const i=$('#mixlist .rnin');if(i){i.focus();i.select()}return}}
  if(!e.target.closest('button,input,label,[data-h]')){const r=e.target.closest('.mrow');if(r&&(e.ctrlKey||e.metaKey||e.shiftKey||MSELON)){const u=S.songs[+r.dataset.k].uid;
    if(e.shiftKey&&MSEL.length){const ks=MSEL.map(x=>S.songs.findIndex(q=>q.uid===x)),a=Math.min(...ks,+r.dataset.k),b=Math.max(...ks,+r.dataset.k);MSEL=S.songs.slice(a,b+1).map(q=>q.uid)}
    else MSEL=MSEL.includes(u)?MSEL.filter(x=>x!==u):MSEL.concat(u);MSELON=MSEL.length>0;S.asel=null;mselUI();renderArr();drawOv();return}}
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.lock){const s2=S.songs[+d.lock];snap();s2.lock=!s2.lock;changed();return toast(s2.lock?s2.name+' is locked: it stays at bar '+start(+d.lock)+' of the mix.':s2.name+' unlocked.')}
  if(d.ins){const k=+d.ins;INSAT=INSAT===k?null:k;renderArr();if(INSAT!=null){toast('Now tap + Add on a song in Your songs: it goes in as song '+(k+1)+'.');document.getElementById('lib')?.scrollIntoView({behavior:'smooth',block:'start'})}return}
  if(d.ms){const s2=S.songs[+d.msk];s2[d.ms]=!s2[d.ms];b.classList.toggle('on',s2[d.ms]);msLive();save();renderArr();drawOv();return}
  if(d.tr)openTrans(+d.tr);if(d.tri)openTrans(+d.tri,true);
  if(d.up){snap();moveSongIdx(+d.up,+d.up-1);fixSel();renderAll();changed()}
  if(d.dn){snap();moveSongIdx(+d.dn,+d.dn+1);fixSel();renderAll();changed()}
  if(d.rm){if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='?';setTimeout(()=>{b.dataset.sure='';b.textContent='✕'},2500);return}
    snap();reorder(()=>S.songs.splice(+d.rm,1));fixSel();renderAll();changed()}
});
$('#mixlist').addEventListener('input',e=>{const r=e.target.closest('[data-gv]');if(!r)return;const v=+r.value,l=document.querySelector(`[data-gl="${r.dataset.gv}"]`);if(l)l.textContent=(v>0?'+':'')+v+' dB'});
$('#mixlist').addEventListener('keydown',e=>{if(!e.target.dataset.mrnin)return;e.stopPropagation();if(e.key==='Enter')e.target.blur();if(e.key==='Escape'){RENAME=null;renderAll()}});
$('#mixlist').addEventListener('focusout',async e=>{const t=e.target;if(!t.dataset||t.dataset.mrnin==null)return;const s2=S.songs[+t.dataset.mrnin],v=t.value.replace(/\s+/g,' ').trim();RENAME=null;if(s2&&v&&v!==s2.name){await renameSongs({[s2.songId]:v});toast('Renamed to '+v+'.')}else renderAll()});
$('#mixlist').addEventListener('change',e=>{const r=e.target.closest('[data-gv]');if(!r)return;snap();S.songs[+r.dataset.gv].gainDb=+r.value;changed();restart()});
let rdrag=null;
$('#mixlist').addEventListener('pointerdown',e=>{const h=e.target.closest('[data-h]');if(!h)return;e.preventDefault();h.setPointerCapture(e.pointerId);rdrag={k:+h.dataset.h,moved:false};snap();h.closest('.mrow').classList.add('dragging')});
$('#mixlist').addEventListener('pointermove',e=>{if(!rdrag)return;const rows=[...document.querySelectorAll('.mrow')];let t=rdrag.k;
  rows.forEach((r,i)=>{const b=r.getBoundingClientRect();if(e.clientY>b.top+b.height/2)t=i});if(e.clientY<rows[0].getBoundingClientRect().top+20)t=0;
  if(t!==rdrag.k){moveSongIdx(rdrag.k,t);rdrag.k=t;rdrag.moved=true;renderArr();document.querySelector(`.mrow[data-k="${t}"]`)?.classList.add('dragging')}});
const rup=()=>{if(!rdrag)return;if(!rdrag.moved)hist.pop();rdrag=null;fixSel();renderAll();changed()};
$('#mixlist').addEventListener('pointerup',rup);$('#mixlist').addEventListener('pointercancel',rup);

// ---------- transitions view ----------
const LADDER=[1,2,4,8,12,16,24,32,48,64,96,128];
function renderTr(){
  const ix=selIdx();if(ix.length<2)return;const k=curIn(),B=S.songs[k];
  $('#trSub').textContent='Transition '+k+' of '+(S.songs.length-1)+(ix.length>2?' · triple drop':'');
  const head=(kk)=>{const s=S.songs[kk],rc=recOf(kk),r=ratio(kk),pct=(r-1)*100,ck=curIn(),pt=kk===ck?outOf(ck):kk===outOf(ck)?ck:kk>0?outOf(kk):null,ok=pt!=null&&keyOk(keyOf(pt),keyOf(kk)),kr=pt!=null?keyRel(keyOf(Math.min(kk,pt)),keyOf(Math.max(kk,pt))):null;
    return `<div class="shead" style="--sc:${COLS[kk%3]}" data-k="${kk}"><i></i><div class="t"><b>${esc(s.name)}</b><span>${s.bpm} BPM${Math.abs(pct)>0.05?` · tempo ${pct>0?'+':''}${pct.toFixed(1)}%`:''}${kk>0&&s.inBar?` · comes in at its bar ${+(+s.inBar).toFixed(2)}`:''}</span></div><span class="key ${keyCls(kr)}" title="${kr?esc(kr.l+': '+kr.tip):''}${keyQ(rc)?' · detection unsure, maybe '+esc((rc.key.alt||[]).join(' or ')):''}">${esc(keyOf(kk)||'?')}${keyQ(rc)}${s.semi?` (${s.semi>0?'+':''}${s.semi})`:''}${kr&&kk>pt?' · '+esc(kr.l):''}</span>${pt!=null&&!ok&&keyOf(kk)&&keyOf(pt)?`<button class="xs fixk" data-a="fixkey" data-fk="${pt}" aria-label="Shift this song's key to match ${esc(S.songs[pt].name)}" title="Shift this song's key to match ${esc(S.songs[pt].name)}">Fix key</button>`:''}${s.semi?`<button class="xs" data-a="unsemi" aria-label="Undo the key shift">↺</button>`:''}<button class="xs ${s.mute?'on':''}" data-a="mute" aria-label="Mute ${esc(s.name)}">M</button><button class="xs ${s.solo?'on':''}" data-a="solo" aria-label="Solo ${esc(s.name)}">S</button></div>`};
  $('#headTop').innerHTML=head(ix[0]);$('#headBot').innerHTML=ix.slice(1).map(head).join('');
  $('#lenTxt').textContent=B.tlen+' bar'+(B.tlen===1?'':'s');
  const last=ix[ix.length-1];
  $('#triBtn').hidden=!(ix.length===3||last<S.songs.length-1);$('#triBtn').textContent=ix.length===3?'Back to two songs':'+ Add the next song (triple drop)';
  $('#pairRow').hidden=ix.length<3;
  if(ix.length>=3)$('#pairs').innerHTML=ix.slice(1).map((kk,i)=>`<button class="sm ${S.pair===i?'on':''}" data-pair="${i}">${i+1}. ${esc(S.songs[outOf(kk)].name.slice(0,16))} → ${esc(S.songs[kk].name.slice(0,16))}</button>`).join('');
  const cur=B.lmode==='drops'?'drops':presetOf(B.tr);
  $('#presets').innerHTML=[...(AUTO?[['auto','✦ Auto']]:[]),...PRESETS.map(p=>[p[0],p[1]]),...(AUTO&&(B.dropSave||B.lmode==='drops')?[['drops','⇵ Lined-up drops']]:[]),['custom','Custom']].map(([id,n])=>`<button class="pchip ${cur===id&&!B.mypre?'on':''}" data-p="${id}">${n}</button>`).join('')
    +MYP.map(m=>`<button class="pchip my ${B.mypre===m.id?'on':''}" data-mp="${m.id}">★ ${esc(m.name)}</button>`).join('')
    +`<button class="pchip add" data-mps="1">+ Save as my preset</button>`+(B.mypre&&MYP.some(m=>m.id===B.mypre)?`<button class="pchip del" data-mpd="${B.mypre}" aria-label="Delete this preset">✕ Delete ★ ${esc(MYP.find(m=>m.id===B.mypre).name)}</button>`:'');
  $('#mpRow').hidden=!mpOpen;
  const X2=B.x2||{};$('#extras').innerHTML='<span class="hint" style="margin:0">Extras</span>'+[['pump','Sidechain pump (new song)','The new song ducks on every beat through the box, like it is pumping to a kick.'],['gate','Trance gate (old song)','The old song is chopped in a 16-step pattern through the box.'],['swell','Reverse swell into the end','A reversed, reverb-washed copy of the bar after the box swells up into it.']].map(([id,n,tip])=>`<button class="sm ${X2[id]?'on':''}" data-x2="${id}" title="${tip}">${n}</button>`).join('')+`<button class="sm ${S.bassMono?'on':''}" data-bm="1" title="Whole mix: everything under 150 Hz in mono">Bass mono (whole mix): ${S.bassMono?'on':'off'}</button>`;
  {const w=trWin(),ex=S.extra||[];const cand=w?S.songs.map((s2,j)=>j).filter(j=>j<ix[1]&&!ix.includes(j)&&songEnd(j)>w[0]+0.5):[];
   $('#keepRow').innerHTML=cand.length||ex.length?'<span class="hint" style="margin:0">Still playing</span>'+cand.concat(extraIdx().filter(j=>!cand.includes(j))).map(j=>{const on=ex.includes(S.songs[j].uid);return`<button class="sm ${on?'on':''}" data-keep="${S.songs[j].uid}">${on?'− Hide':'+ Show'} ${j+1}. ${esc(S.songs[j].name.slice(0,22))}</button>`}).join(''):'';$('#keepRow').hidden=!(cand.length||ex.length)}
  $('#trRows').innerHTML=ROWS.map(R=>{const v=B.tr[R.id],open=S.openRow===R.id,lab=v==='custom'?'Custom':(R.opts.find(o=>o[0]===v)||['','None'])[1];
    return `<div class="trow ${open?'open':''}"><button class="trh" data-row="${R.id}" aria-expanded="${open}"><i style="background:${R.c}"></i><span class="n">${R.n}</span><span class="v">${lab}</span><span class="c" aria-hidden="true">${open?'⌃':'⌄'}</span></button>${open?`<div class="trb"><div class="chips">${R.opts.map(o=>`<button class="sm ${v===o[0]?'on':''}" data-opt="${R.id}:${o[0]}">${o[1]}</button>`).join('')}</div><p class="hint">${R.note}</p><button class="sm" data-fine="${R.id}">${R.id==='loop'?'✎ Edit loops (start, length, sizes)':'✎ Fine-tune points'}</button></div>`:''}</div>`}).join('');
  $('#kl2').classList.toggle('on',S.keyLock);$('#kl2').setAttribute('aria-checked',S.keyLock);$('#follow').classList.toggle('on',!!S.follow);$('#vround').classList.toggle('on',!!S.vround);$('#vround').setAttribute('aria-checked',!!S.vround);$('#phrase').classList.toggle('on',!!S.phrase);$('#phrase').setAttribute('aria-checked',!!S.phrase);$('#follow').setAttribute('aria-checked',!!S.follow);
  $('#fineBox').hidden=!S.fine;$('#simpleBox').hidden=!!S.fine;$('#loopsec').hidden=true;$('#ptOnly').hidden=$('#ptHint').hidden=S.fine&&S.lane==='loops';$('#ptOnly').style.display=S.fine&&S.lane==='loops'?'none':'contents';$('#loopEd').hidden=!(S.fine&&S.lane==='loops');
  {const ft=$('#fineTog');if(ft){ft.textContent=S.fine?'✓ Done fine-tuning':'✎ Fine-tune';ft.classList.toggle('pri',!S.fine)}}
  if(S.fine){$('#fineTitle').textContent='Fine-tuning: '+(S.lane==='loops'?'Loops':LN[S.lane].n);tabs();loopList();renderLoopEd();showSel()}
  $('#ldeck').innerHTML=ix.map(kk=>`<option value="${kk}">${esc(S.songs[kk].name)}</option>`).join('');
  $('#trPrev').disabled=ix[1]<=1;$('#trNext').disabled=last>=S.songs.length-1;
  dropPickUI(k);rowsPanel();versUI();loopUI();szUI();triUI();rateUI();abUI();sizeCv();dirty=true;draw();
}
function sizeCv(){const n=rowIdx().length,ph=innerWidth<700;const h=document.body.classList.contains('bigtr')?Math.max(200,innerHeight-(document.querySelector('body>header')?.offsetHeight||60)-150):S.fine?Math.min(innerHeight*0.62,n*(ph?150:170)+RU):n*(ph?112:140)+RU;if(Math.abs(cv.clientHeight-h)>1)cv.style.height=h+'px'}
$('#pairs').onclick=e=>{const b=e.target.closest('[data-pair]');if(!b)return;S.pair=+b.dataset.pair;fitView();renderTr()};
// drops = 4-bar phrase starts where the bass jumps to near full after a quieter stretch, at least 16 bars apart
const DROPC={};
function mainDrops(k){const r=recOf(k),s=S.songs[k];if(!r||!r.pl)return mainDropsOld(k);const key=r.id+'@'+s.bpm+'@'+s.offset+'@'+JSON.stringify(r.secOv2||{});if(DROPC[r.id]&&DROPC[r.id].key===key)return DROPC[r.id].v;
  const sb=sBar(k),nb=Math.floor((r.dur-s.offset)/sb),E=[];for(let b=0;b<nb;b++){const i0=Math.max(0,Math.floor((s.offset+b*sb)*100)),i1=Math.min(r.pl.length,Math.floor((s.offset+(b+1)*sb)*100));let m=0;for(let q=i0;q<i1;q++)m+=r.pl[q];E.push(m/Math.max(1,i1-i0))}
  const p90=[...E].sort((x,y)=>x-y)[Math.floor(0.9*(E.length-1))]||1e-6,mean=(a,b)=>{let t=0,n=0;for(let i=Math.max(0,a);i<Math.min(E.length,b);i++){t+=E[i];n++}return n?t/n:0};
  // a drop: the next 8 bars are near full bass, the 4 bars before were clearly lower (build-up, break or a short pre-drop gap)
  for(let i=0;i<E.length;i++)E[i]=Math.min(1,E[i]/p90);
  const c=[];for(let b=4;b+8<=nb;b+=4){const after=mean(b,b+8),pre=mean(b-4,b),jump=after-pre;if(after>=0.8&&pre<=0.65&&jump>=0.25)c.push([jump,b])}
  c.sort((x,y)=>y[0]-x[0]);const pick=[];for(const[j,b]of c)if(pick.every(q=>Math.abs(q-b)>=16))pick.push(b);pick.sort((x,y)=>x-y);
  const v=pick.length?pick:mainDropsOld(k);DROPC[r.id]={key,v};return v}
function mainDropsOld(k){const l=secOf(k),o=[];let i=0;while(i<l.length){if(l[i]!=='drop'){i++;continue}let j=i;
    while(j<l.length){if(l[j]==='drop'){j++;continue}let g=j;while(g<l.length&&l[g]!=='drop')g++;if(g<l.length&&g-j<4){j=g;continue}break}
    if(j-i>=16)o.push(i/2);i=j}
  return o.length?o:l.map((v,i2)=>v==='drop'&&(i2===0||l[i2-1]!=='drop')?i2/2:null).filter(v=>v!=null)}
function dropPickUI(k){const o=outOf(k),A=S.songs[o],da=mainDrops(o),db=mainDrops(k),P=S.songs[k].dpick||{};
  $('#dpA').innerHTML=da.map((b,i)=>`<option value="${i}" ${P.ia===i?'selected':''}>Drop ${i+1} · its bar ${b+1}</option>`).join('');
  $('#dpB').innerHTML=db.map((b,i)=>`<option value="${i}" ${P.ib===i?'selected':''}>Drop ${i+1} · its bar ${b+1}</option>`).join('');
  $('#dpAn').textContent=A.name;$('#dpBn').textContent=S.songs[k].name;$('#dropPick').hidden=!P.on}
$('#dpA').onchange=$('#dpB').onchange=()=>{const k=curIn();if(k==null)return;lineUpDrops(+$('#dpA').value,+$('#dpB').value)};
function lineUpDrops(ia,ib,kk,q){
  const k=kk??curIn();if(k==null)return;const o=outOf(k),A=S.songs[o],B=S.songs[k];
  const daB=mainDrops(o),dbB=mainDrops(k),da=daB.map(b=>start(o)+(b-A.inBar)),db=dbB;
  if(!da.length||!db.length)return q?false:toast('Could not find a drop in '+(!da.length?A.name:B.name)+'. Try sliding the songs by hand instead.');
  const cur=start(k);if(ia==null){ia=da.findIndex(t=>t>=cur&&t>start(o));if(ia<0)ia=da.length-1}if(ib==null)ib=db.findIndex(b=>b>=2);if(ib<0)ib=0;
  const TA=da[ia],dB=db[ib],lead=Math.min(16,dB);
  if(TA-lead<start(o))return q?false:toast('The drop of '+A.name+' is too early to line up with.');
  if(B.lmode!=='drops')keepCustom(k);if(!q)snap();B.dpick={ia,ib,on:true};boxEdit(k,b=>{b.entry=TA-lead-start(o);b.tlen=Math.max(lead+16,b.tlen)});B.inBar=dB-lead;
  clearRows(k,TRK);B.tr={vol:'double',eq:'none',filt:'none',fx:'none',loop:'none'};genRows(k,TRK);
  const at=TA-start(k);B.lanes.low=B.lanes.low.filter(p=>p[0]<0||p[0]>B.tlen);const so=start(o);A.lanes.low=A.lanes.low.filter(p=>p[0]+so<start(k)||p[0]+so>start(k)+B.tlen);
  A.lanes.low.push([TA-so,1],[TA-so,0]);A.lanes.low.sort((x,y)=>x[0]-y[0]);B.lanes.low.push([at,0],[at,1]);B.lanes.low.sort((x,y)=>x[0]-y[0]);B.tr.eq='custom';B.lmode='drops';B.dropSave=JSON.parse(JSON.stringify(trData(k)));
  if(q)return true;S.play=TA-8;fitView();changed();dropPickUI(k);toast('Drops lined up at bar '+(+TA.toFixed(2))+'. Wrong drop? Pick another one below. Both play at full and the basslines swap on the drop.')}
$('#dropBtn').onclick=()=>lineUpDrops();
$('#triBtn').onclick=()=>{const ix=selIdx();if(ix.length===3)openTrans(ix[1]);else openTrans(ix[1],true)};
$('#trReset').onclick=()=>{const w=trWin();if(!w)return;S.play=w[0]-4;if(live){stop(true);S.play=w[0]-4;play()}else{draw();drawOv()}};
// grow (n>0) or shrink (n<0) a transition at its start: the new song comes in earlier, playing from earlier in itself,
// so both songs stay lined up exactly as they are and nothing after the box moves. Returns the bars actually changed.
function growStart(k,n){const B=S.songs[k];if(!(k>0)||!n)return 0;if(B.lock){toast(B.name+' is locked in place.');return 0}
  n=Math.min(n,B.entry);n=Math.max(n,-(B.tlen-1));if(!n)return 0;
  const dep=[k,...insOf(k).filter(m=>m!==k)].map(m=>({m,ids:genIds(m)}));dep.forEach(q=>clearRows(q.m,q.ids));
  for(const q of KEYS)B.lanes[q].forEach(p=>{p[0]+=n});B.loops.forEach(l=>{l.at+=n});
  B.entry-=n;B.inBar-=n;B.tlen+=n;if(B.end!=null&&B.end>0)B.end+=n;const N=S.songs[k+1];if(N)N.entry+=n;
  dep.forEach(q=>genRows(q.m,q.ids));B.vcur=-1;return n}
$('#lenEarly').onclick=()=>{const k=curIn();if(k==null)return;snap();const got=growStart(k,4);if(!got){hist.pop();return toast('The transition cannot start any earlier.')}fitView();changed();toast('The transition now starts '+got+' bars earlier. Both songs stay lined up.')};
$('#lenDn').onclick=()=>stepLen(-1);$('#lenUp').onclick=()=>stepLen(1);
function stepLen(dir){const k=curIn();if(k==null)return;const B=S.songs[k];const nv=dir>0?(LADDER.find(v=>v>B.tlen)??B.tlen):([...LADDER].reverse().find(v=>v<B.tlen)??B.tlen);
  if(nv===B.tlen)return;snap();boxEdit(k,b=>{b.tlen=nv});fitView();changed()}
// ---------- backup: every mix + your presets (+ optionally the song files) in one .mixlab file, to move between laptop and phone ----------
// a safe file name: what the person typed, else the default; the extension is always added
const fileName=(typed,def,ext)=>{let n=(typed||'').trim()||def;n=n.replace(/\.(mp3|mixlab)$/i,'').replace(/[\\/:*?"<>|\u0000-\u001f]+/g,'-').replace(/\s+/g,' ').trim().slice(0,120)||'mix';return n+ext};
async function saveBlob(blob,name){try{if(!dl)throw{code:'unavailable'};await dl.save({filename:name,data:blob});toast('Saved '+name+'.')}catch(e){if(e&&e.code==='declined')return;const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000)}}
async function backup(withSongs){
  await flushMix();const mixes=[];for(const m of MIXES){const str=await dbGet('kv','mix:'+m.id);if(str)mixes.push({id:m.id,name:m.name,data:str})}
  const used=new Set();mixes.forEach(m=>{try{const d=JSON.parse(m.data);d.songs.forEach(s=>used.add(s.songId));(d.vox||[]).forEach(v=>used.add(v.songId))}catch(e){}});
  const recs=[...LIB.values()].filter(r=>!r.demo&&(withSongs?true:used.has(r.id)));const files=[];let off=0;
  if(withSongs)for(const r of recs){const f=await fileOf(r.id);if(!f)continue;files.push({id:r.id,type:f.type||'audio/mpeg',name:f.name||r.name,off,len:f.size,f});off+=f.size}
  const head=JSON.stringify({app:'mixlab',v:1,t:Date.now(),cur:S.mixId,mixes,mypresets:MYP,songs:recs,files:files.map(({f,...x})=>x)});
  const hb=new TextEncoder().encode(head),pre=new TextEncoder().encode('MIXLAB1\n'+hb.length+'\n');
  const blob=new Blob([pre,hb,...files.map(x=>x.f)],{type:'application/octet-stream'});
  await saveBlob(blob,fileName($('#bkName').value,'mix-lab-backup-'+new Date().toISOString().slice(0,10)+(withSongs?'-with-songs':''),'.mixlab'));
  $('#bkMsg').textContent=`Backup: ${mixes.length} mix${mixes.length===1?'':'es'}, ${MYP.length} preset${MYP.length===1?'':'s'}${withSongs?', '+files.length+' song files':''}, ${(blob.size/1048576).toFixed(1)} MB.`}
async function restoreBackup(file){
  const msg=$('#bkMsg');msg.textContent='Reading backup…';
  try{const firstTxt=new TextDecoder().decode(await file.slice(0,40).arrayBuffer());const m=/^MIXLAB1\n(\d+)\n/.exec(firstTxt);if(!m)throw new Error('This is not a Mix Lab backup file.');
    const st=m[0].length,hl=+m[1],j=JSON.parse(new TextDecoder().decode(await file.slice(st,st+hl).arrayBuffer())),base=st+hl;
    const idMap={};let addedSongs=0,missing=0;
    for(const r of j.songs||[]){
      const local=[...LIB.values()].find(x=>x.id===r.id)||[...LIB.values()].find(x=>!x.demo&&x.name===r.name&&Math.abs((x.dur||0)-(r.dur||0))<1);
      const fx=(j.files||[]).find(f=>f.id===r.id);
      if(local){idMap[r.id]=local.id;if(r.key&&r.key.manual&&!(local.key&&local.key.manual)){local.key=r.key;await dbPut('songs',local)}continue}
      if(fx){const f=new File([file.slice(base+fx.off,base+fx.off+fx.len)],fx.name,{type:fx.type});const rec=Object.assign({},r);LIB.set(r.id,rec);FILES.set(r.id,f);await dbPut('files',f,r.id);await dbPut('songs',rec);idMap[r.id]=r.id;addedSongs++}
      else missing++}
    let n=0;for(const mx of j.mixes||[]){let d=JSON.parse(mx.data);d.songs.forEach(s=>{if(idMap[s.songId])s.songId=idMap[s.songId]});(d.vox||[]).forEach(v=>{if(idMap[v.songId])v.songId=idMap[v.songId]});
      const exists=MIXES.some(x=>x.id===mx.id);if(exists){d.mixId=uid();d.mixName=(d.mixName||mx.name)+' (from backup)'}
      await dbPut('kv',JSON.stringify(d),'mix:'+d.mixId);MIXES.push(Object.assign({id:d.mixId,name:d.mixName||mx.name,t:Date.now(),n:d.songs.length,kind:d.kind||'mix'},d.kind==='lab'?labRow(d):{}));n++}
    await dbPut('kv',MIXES,'mixes');
    let np=0;for(const p of j.mypresets||[])if(!MYP.some(x=>x.name===p.name)){MYP.push(p);np++}saveMyp();
    mixUI2();renderLib();
    msg.textContent=`Restored ${n} mix${n===1?'':'es'}, ${np} new preset${np===1?'':'s'}${addedSongs?', '+addedSongs+' songs':''}.`+(missing?` ${missing} song${missing===1?' is':'s are'} not on this device: add the files in Your songs, then open the mix again.`:' Pick a mix from the list at the top of Arrange.');
  }catch(e){msg.textContent='Could not restore: '+(e.message||e)}}
$('#bkMixes').onclick=()=>backup(false);$('#bkAll').onclick=()=>backup(true);
$('#bkFile').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)restoreBackup(f)};
// ---------- triple drops as one unit: presets that set up both transitions of a three-song stack together ----------
const TRIP=[['tdrop','⇶ Triple drop','All three drops land on the same bar, all at full volume. Only the third song keeps its bass.'],['relay','↝ Bass relay 1→2→3','The three songs overlap; the bass passes from song 1 to 2 to 3 at even steps.']];
function triUI(){const ix=selIdx(),on=ix.length===3;$('#triRow').hidden=!on;if(!on)return;const c=S.songs[ix[2]].tri;
  $('#triChips').innerHTML=TRIP.filter(t=>AUTO||t[0]!=='tdrop').map(([id,n])=>`<button class="pchip ${c===id?'on':''}" data-tri3="${id}">${n}</button>`).join('');$('#triNote').textContent=c?TRIP.find(t=>t[0]===c)[2]+' Fine-tune each pair below.':'Set up all three songs at once, then fine-tune each pair below.'}
function triApply(id){const ix=selIdx();if(ix.length!==3)return;const[k0,k1,k2]=ix,B=S.songs[k1],C=S.songs[k2];snap();
  if(id==='relay'){keepCustom(k1);keepCustom(k2);const L=Math.max(8,B.tlen);B.lmode=C.lmode=null;
    boxEdit(k1,b=>{b.tlen=L});setPreset(k1,'bass');C.inBar=0;C.entry=Math.round(L/2)+1;C.tlen=L;setPreset(k2,'bass')}
  else{if(lineUpDrops(null,null,k1,true)!==true){hist.pop();return toast('Could not find drops to line up in the first two songs.')}
    const TA=B.dpick&&mainDrops(k0).length?start(k0)+(mainDrops(k0)[B.dpick.ia]-S.songs[k0].inBar):null;
    const d2=mainDrops(k1).map(b=>start(k1)+(b-B.inBar));let ia=0,bd=1e9;d2.forEach((t,i)=>{if(TA!=null&&Math.abs(t-TA)<bd){bd=Math.abs(t-TA);ia=i}});
    if(lineUpDrops(ia,null,k2,true)!==true){hist.pop();return toast('Could not find a drop to line up in '+C.name+'.')}
    const at=d2[ia]-start(k1);B.lanes.low=B.lanes.low.filter(p=>Math.abs(p[0]-at)>1e-6);B.lanes.low.push([at,0]);B.lanes.low.sort((x,y)=>x[0]-y[0]);
    B.dpick.on=false;C.dpick.on=false;S.play=d2[ia]-8}
  C.tri=id;fitView();renderTr();changed();toast(TRIP.find(t=>t[0]===id)[1].replace(/^\S+ /,'')+' set up for all three songs.')}
$('#triChips').onclick=e=>{const b=e.target.closest('[data-tri3]');if(b)triApply(b.dataset.tri3)};
// ---------- rate transitions (stored on the incoming song, shown in the mix list) ----------
function rateUI(){const k=curIn();if(k==null)return;const v=S.songs[k].rate||0;$('#rate').innerHTML=[1,2,3,4,5].map(n=>`<button class="star ${n<=v?'on':''}" data-rate="${n}" aria-label="Rate ${n} of 5">${n<=v?'★':'☆'}</button>`).join('')}
$('#rate').onclick=e=>{const b=e.target.closest('[data-rate]');if(!b)return;const k=curIn();if(k==null)return;const n=+b.dataset.rate,B=S.songs[k];B.rate=B.rate===n?0:n;rateUI();changed()};
// ---------- copy a transition's shape to other pairs ----------
function shapeOf(k){const d=JSON.parse(JSON.stringify(trData(k)));delete d.entry;delete d.inBar;d.lmode=null;return d}
function copyTr(all){const k=curIn();if(k==null)return;const d=shapeOf(k),src=S.songs[k];snap();let n=0;
  for(let j=1;j<S.songs.length;j++){if(j===k||(!all&&j!==k+1))continue;const B=S.songs[j];if(!(B.tlen>0))continue;keepCustom(j);const dd=JSON.parse(JSON.stringify(d));dd.entry=B.entry;dd.inBar=B.inBar;trApply(j,dd);B.mypre=src.mypre||null;B.vcur=-1;n++}
  changed();renderTr();toast(n?'Copied this transition to '+n+' other transition'+(n>1?'s':'')+'. Undo puts them back.':'There is no next transition to copy to.')}
$('#cpNext').onclick=()=>copyTr(false);
$('#cpAll').onclick=()=>{const b=$('#cpAll');if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='Tap again: overwrite all';setTimeout(()=>{b.dataset.sure='';b.textContent='Copy to all transitions'},2500);return}b.dataset.sure='';b.textContent='Copy to all transitions';copyTr(true)};
// ---------- swipe left/right on the phone to move between transitions ----------
{let sw=null;const tr=$('#tr');
  tr.addEventListener('touchstart',e=>{const t=e.target;if(t.closest('#wrap,input,select,textarea,#mini,.chips'))return sw=null;const p=e.touches[0];sw={x:p.clientX,y:p.clientY,t:Date.now()}},{passive:true});
  tr.addEventListener('touchend',e=>{if(!sw)return;const p=e.changedTouches[0],dx=p.clientX-sw.x,dy=p.clientY-sw.y;const ok=Math.abs(dx)>70&&Math.abs(dy)<45&&Date.now()-sw.t<600;sw=null;if(!ok)return;
    const btn=dx<0?$('#trNext'):$('#trPrev');if(!btn.disabled){btn.click();toast(dx<0?'Next transition':'Previous transition')}},{passive:true})}
// ---------- tracklist with times ----------
function tracklist(){const st=starts(),sp=spb();return S.songs.map((s,k)=>{if(k&&s.split&&S.songs[k-1].songId===s.songId)return null;const t=k?st[k]+Math.min(s.tlen||0,16)/2:0;return fmtT(t*sp)+'  '+s.name}).filter(Boolean).join('\n')}
$('#tlCopy').onclick=async()=>{const txt=$('#tlOut').value;try{await navigator.clipboard.writeText(txt);toast('Tracklist copied.')}catch(e){$('#tlOut').select();document.execCommand&&document.execCommand('copy');toast('Tracklist selected: press Ctrl+C if it did not copy.')}};
$('#exList').onclick=async()=>{const txt=(S.mixName?S.mixName+'\n\n':'')+tracklist();$('#tlOut').hidden=false;$('#tlTools').hidden=false;$('#tlOut').value=txt;
  try{await navigator.clipboard.writeText(txt);toast('Tracklist copied.')}catch(e){$('#tlOut').select();toast('Tracklist below: select and copy it.')}};
// ---------- energy curve: per bar, each song's bass+mids energy x its volume line, summed ----------
const SE={};function songE(k){const r=recOf(k),s=S.songs[k];if(!r||!r.pf)return[];const key=r.id+'@'+s.bpm+'@'+s.offset;if(SE[r.id]&&SE[r.id].key===key)return SE[r.id].v;
  const sb=sBar(k),nb=Math.floor((r.dur-s.offset)/sb),v=[];for(let b=0;b<nb;b++){const i0=Math.max(0,Math.floor((s.offset+b*sb)*100)),i1=Math.min(r.pf.length,Math.floor((s.offset+(b+1)*sb)*100));let m=0;for(let q=i0;q<i1;q++)m+=r.pf[q];v.push(m/Math.max(1,i1-i0))}
  SE[r.id]={key,v};return v}
function mixEnergy(t){let e=0;S.songs.forEach((s,k)=>{if(!audible(k))return;const sb=songBarAt(segs(k),t);if(sb==null)return;const E=songE(k),v=E[Math.floor(sb)]||0,vol=lv(s.lanes.vol,1,t-start(k));e+=v*vol*vol*trim(k)});return e}
$('#ovE').onclick=()=>{S.showE=!S.showE;$('#ovE').classList.toggle('on',!!S.showE);drawOv();save()};$('#ovE').classList.toggle('on',!!S.showE);
// ---------- fit the mix to a target length: every song comes in earlier or later by the same amount ----------
$('#tgtGo').onclick=()=>{const min=+$('#tgtMin').value;if(!(min>0))return toast('Type a length in minutes first.');if(S.songs.length<2)return toast('Add at least two songs first.');
  snap();const T=min*60/spb();for(let it=0;it<3;it++){const L=soundEnd(),n=S.songs.length-1,per=(L-T)/n;if(Math.abs(L-T)<2)break;
    for(let k=1;k<S.songs.length;k++){const B=S.songs[k],pl=songEnd(k-1)-start(k-1),ne=Math.round((B.entry-per)/4)*4,cl=Math.max(16,Math.min(pl-Math.min(8,B.tlen||8),ne));if(cl!==B.entry)boxEdit(k,b=>{b.entry=cl},false,true)}}
  const got=soundEnd()*spb()/60;renderAll();changed();toast('The mix is now '+got.toFixed(1)+' minutes'+(Math.abs(got-min)>0.5?' (as close as the songs allow; add or remove a song to get nearer)':'')+'. Undo puts it back.')};
// ---------- big editor (best with the phone turned sideways) ----------
$('#bigEd').onclick=()=>{const on=!document.body.classList.contains('bigtr');document.body.classList.toggle('bigtr',on);$('#bigEd').textContent=on?'✕ Exit big editor':'⤢ Big editor';sizeCv();resize();if(on)window.scrollTo(0,0)};
addEventListener('resize',()=>{if(document.body.classList.contains('bigtr')){sizeCv();resize()}});
// ---------- A/B compare: loop the transition, swapping between two presets on every pass ----------
let AB=null;
function abOpts(){return[['cur','As it is now'],...PRESETS.map(p=>[p[0],p[1]]),...MYP.map(m=>['my:'+m.id,'★ '+m.name])]}
function abApply(k,id){const B=S.songs[k];if(id==='cur'){trApply(k,JSON.parse(JSON.stringify(AB.orig)));return}
  if(id.startsWith('my:')){const m=MYP.find(x=>x.id===id.slice(3));if(!m)return;const d=JSON.parse(JSON.stringify(m.d));d.entry=B.entry;d.inBar=B.inBar;d.lmode=null;trApply(k,d);B.mypre=m.id;return}
  trApply(k,JSON.parse(JSON.stringify(AB.orig)));setPreset(k,id)}
function abUI(){const o=abOpts().map(([v,n])=>`<option value="${v}">${esc(n)}</option>`).join('');const a=$('#abA'),b=$('#abB'),va=a.value,vb=b.value;a.innerHTML=o;b.innerHTML=o;a.value=va||'cur';b.value=vb||'bass';
  $('#abGo').hidden=!!AB;$('#abKeepA').hidden=$('#abKeepB').hidden=!AB;$('#abNow').textContent=AB?'Now playing: '+(AB.ph?'B':'A'):''}
function abSwap(){AB.ph=1-AB.ph;abApply(AB.k,AB.ph?AB.b:AB.a);toast('Now playing '+(AB.ph?'B':'A'));abUI()}
$('#abGo').onclick=()=>{const k=curIn();if(k==null)return;const w=trWin();if(!w)return;snap();AB={k,a:$('#abA').value,b:$('#abB').value,ph:0,orig:trData(k),loop0:S.loop};
  S.loop=true;loopUI();abApply(k,AB.a);if(live)stop(true);S.play=w[0]-4;play();abUI();draw();toast('Playing A. It switches to B on the next pass.')};
const abKeep=w=>{if(!AB)return;stop();const k=AB.k;abApply(k,w==='a'?AB.a:AB.b);S.loop=AB.loop0;AB=null;loopUI();fitView();renderTr();changed();toast('Kept '+w.toUpperCase()+'.')};
$('#abKeepA').onclick=()=>abKeep('a');$('#abKeepB').onclick=()=>abKeep('b');
// ---------- DnB Vocal Maker: acapellas laid over the mix as their own layers, stretched to the mix BPM (key lock) and shiftable in key ----------
const voxBar=v=>240/v.bpm;
function voxBars(v){if(v.loopLen)return v.loopLen*(v.reps||1);const r=LIB.get(v.songId);const full=r&&r.dur?(r.dur-v.offset)/voxBar(v):32;return v.len>0?Math.min(v.len,full):full}
const voxOver=(v,a,b)=>v.at<b&&v.at+voxBars(v)>a;
const voxP=v=>(S.keyLock?1:mBpm()/v.bpm)*Math.pow(2,(v.semi||0)/12);
const voxKey=v=>{const P=voxP(v);return tpKey(v.songId,(mBpm()/v.bpm)/P,P)};
function playV(v){const e=PB.get(voxKey(v));if(!e)return null;e.used=Date.now();const r=mBpm()/v.bpm,P=voxP(v),q=r/P;return e.lock?{buf:e.buf,sec:x=>(v.offset+x*voxBar(v))/r,rate:1}:{buf:e.buf,sec:x=>v.offset+x*voxBar(v),rate:r}}
function prepV(v){const key=voxKey(v);if(PB.has(key))return Promise.resolve();if(PEND.has(key))return PEND.get(key);const P=voxP(v),q=(mBpm()/v.bpm)/P,lock=!key.endsWith('@raw');
  const p=(async()=>{try{const raw=await decode(v.songId);if(!lock)PB.set(key,{buf:raw,lock:false,used:Date.now()});else{const nb=await renderBuf(raw,q,P);PB.set(key,{buf:nb,lock:true,used:Date.now()})}}catch(e){toast(String(e.message||e))}PEND.delete(key)})();PEND.set(key,p);return p}
function schedVox(g,from,to,t0,pos,hor){g.vdone=g.vdone||new Set();const k2=spb();
  for(const v of S.vox||[]){if(v.mute)continue;const sg=v.loopLen?Array.from({length:v.reps||1},(_,j)=>({t0:v.at+j*v.loopLen,t1:v.at+(j+1)*v.loopLen,sb:v.from||0})):[{t0:v.at,t1:v.at+voxBars(v),sb:0}];
   sg.forEach((x,j)=>{const id=v.uid+':'+j;if(g.vdone.has(id))return;const a=Math.max(x.t0,from),e=Math.min(x.t1,to);if(e<=a)return;if(a>hor+8){prepV(v);return}
    const P=playV(v);if(!P){prepV(v);return}g.vdone.add(id);let off=P.sec(x.sb+a-x.t0),when=t0+(a-from)*k2,dur=(e-a)*k2;if(off<0){when+=-off/P.rate;dur-=-off/P.rate;off=0}if(dur<=0.01||off>=P.buf.duration)return;
    const src=g.ctx.createBufferSource();src.buffer=P.buf;src.playbackRate.value=P.rate;const gn=g.ctx.createGain(),r=LIB.get(v.songId),tr=S.loud&&r&&r.lufs!=null&&r.lufs>-60?Math.max(0.25,Math.min(2,Math.pow(10,(TARGET-r.lufs)/20))):1;
    const G=(v.gain??1)*tr,vs=v.at,ve=v.at+voxBars(v),fv=t=>{let m=1;if(v.fin>0&&t<vs+v.fin)m=Math.min(m,(t-vs)/v.fin);if(v.fout>0&&t>ve-v.fout)m=Math.min(m,(ve-t)/v.fout);return Math.max(0,m)};
    gn.gain.setValueAtTime(0,when);gn.gain.linearRampToValueAtTime(G*fv(a),when+0.01);const n=Math.min(64,Math.ceil((e-a)*4));for(let i=1;i<=n;i++){const t=a+(e-a)*i/n;gn.gain.linearRampToValueAtTime(G*fv(t)*(i===n?1:1),Math.min(when+dur-0.03,when+(t-a)*k2))}gn.gain.linearRampToValueAtTime(0,when+dur);
    src.connect(gn);gn.connect(g.master);const now=g.ctx.currentTime;src.start(Math.max(when,now),off+Math.max(0,now-when)*P.rate,dur*P.rate);g.srcs.push(src)})}}
function addVox(id){const r=LIB.get(id);if(!r)return;snap();S.vox=S.vox||[];let bpm=r.bpm||174;while(bpm<120)bpm*=2;
  const at=Math.max(0,Math.round(S.play));S.vox.push({uid:uid(),songId:id,name:r.name,bpm:+bpm.toFixed(2),offset:r.offset||0,at,gain:1,semi:0,len:null,mute:false});
  renderVox();drawOv();changed();toast('Added '+r.name+' as a vocal layer at bar '+at+'. Set its real BPM below: acapellas are hard to detect, so check the BPM the source lists.');$('#voxsec').scrollIntoView({behavior:'smooth',block:'nearest'})}
function renderVox(){const el=$('#voxlist');if(!el)return;const L=S.vox||[];$('#voxsec').hidden=!L.length;
  el.innerHTML=L.map((v,i)=>{const r=LIB.get(v.songId),kc=r?.key?.camelot?camShift(r.key.camelot,v.semi||0):'?';return `<div class="item vox" data-v="${i}"><div class="t" style="flex:1 1 100%"><div>${v.loopLen?'⟳':'🎤'} ${esc(v.name)}${v.loopLen?' · loop from its bar '+(v.from+1):''}</div><div class="m">plays bars ${+v.at.toFixed(2)}–${+(v.at+voxBars(v)).toFixed(1)} · key ${esc(kc)}${v.semi?' ('+(v.semi>0?'+':'')+v.semi+')':''} · stretched ${((mBpm()/v.bpm-1)*100).toFixed(1)}%</div></div>
    <div class="tools"><label class="hint" style="margin:0">BPM</label><input type="number" step="0.01" value="${v.bpm}" data-vf="bpm" style="width:84px"><button class="xs" data-va="half">½×</button><button class="xs" data-va="dbl">2×</button>
    <label class="hint" style="margin:0">Starts at mix bar</label><input type="number" step="0.25" value="${v.at}" data-vf="at" style="width:76px"><button class="xs" data-va="here">At playhead</button>
    ${v.loopLen?`<label class="hint" style="margin:0">From its bar</label><input type="number" step="1" min="1" value="${(v.from||0)+1}" data-vf="from" style="width:70px"><label class="hint" style="margin:0">Loop</label><select data-vf="loopLen" style="width:auto">${[0.5,1,2,4,8,16].map(n=>`<option value="${n}" ${v.loopLen===n?'selected':''}>${fmtB(n)} bar${n>1?'s':''}</option>`).join('')}</select><label class="hint" style="margin:0">Repeats</label><input type="number" step="1" min="1" value="${v.reps||1}" data-vf="reps" style="width:60px">`:`<label class="hint" style="margin:0">Length (bars)</label><input type="number" step="1" min="1" value="${v.len||''}" placeholder="all" data-vf="len" style="width:64px">`}
    <label class="hint" style="margin:0">Fade in / out</label><input type="number" step="1" min="0" value="${v.fin||0}" data-vf="fin" style="width:56px"><input type="number" step="1" min="0" value="${v.fout||0}" data-vf="fout" style="width:56px">
    <label class="hint" style="margin:0">Timing</label><button class="xs" data-va="b-">◀ beat</button><button class="xs" data-va="b+">beat ▶</button><button class="xs" data-va="f-">◀ 10ms</button><button class="xs" data-va="f+">10ms ▶</button>
    <label class="hint" style="margin:0">Key</label><button class="xs" data-va="k-">−1</button><button class="xs" data-va="k+">+1</button>
    <label class="hint" style="margin:0">Volume</label><input type="range" min="0" max="150" value="${Math.round((v.gain??1)*100)}" data-vf="gain" style="width:110px">
    <button class="xs ${v.mute?'on':''}" data-va="mute">M</button><button class="xs" data-va="play">▶ From its start</button><button class="xs" data-va="rm" aria-label="Remove this vocal">✕</button></div></div>`}).join('')}
$('#aLoop').onclick=()=>{const k=aselK();if(k<0)return toast('Tap a song in the timeline first.');const s0=S.songs[k],p=live?livePos():S.play,sb=songBarAt(segs(k),p);if(sb==null)return toast('Move the playhead onto '+s0.name+' first: the loop starts at the bar under it.');
  snap();S.vox=S.vox||[];const at=Math.max(0,Math.round(p));S.vox.push({uid:uid(),songId:s0.songId,name:s0.name,bpm:s0.bpm,offset:s0.offset,at,from:Math.floor(sb),loopLen:4,reps:4,gain:1,semi:s0.semi||0,len:null,mute:false});
  renderVox();drawOv();changed();toast('Sampled a 4-bar loop from bar '+(Math.floor(sb)+1)+' of '+s0.name+'. It plays 4 times from bar '+at+'. Change it under Layers.')};
// ---------- timeline notes: short text pinned to a bar in Arrange ----------
function renderMarks(){const el=$('#marks');if(!el)return;const M=(S.marks||[]).slice().sort((a,b)=>a.at-b.at);el.innerHTML=M.map(m=>`<span class="mark" data-m="${m.id}"><button class="xs" data-mgo="${m.id}">bar ${+m.at.toFixed(2)}</button><input type="text" value="${esc(m.text)}" data-mtx="${m.id}" aria-label="Note text" style="width:160px"><button class="xs" data-mrm="${m.id}" aria-label="Delete note">✕</button></span>`).join('')}
$('#aNote').onclick=()=>{snap();S.marks=S.marks||[];const id=uid();S.marks.push({id,at:Math.round((live?livePos():S.play)*4)/4,text:'Note'});renderMarks();drawOv();changed();const i=document.querySelector(`[data-mtx="${id}"]`);if(i){i.focus();i.select()}};
$('#marks').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const id=b.dataset.mgo||b.dataset.mrm,m=(S.marks||[]).find(x=>x.id===id);if(!m)return;if(b.dataset.mgo)seekTo(m.at);else{snap();S.marks=S.marks.filter(x=>x!==m);renderMarks();drawOv();changed()}});
$('#marks').addEventListener('change',e=>{const id=e.target.dataset.mtx,m=(S.marks||[]).find(x=>x.id===id);if(!m)return;m.text=e.target.value.trim()||'Note';drawOv();changed()});
$('#marks').addEventListener('keydown',e=>{if(e.target.dataset.mtx){e.stopPropagation();if(e.key==='Enter')e.target.blur()}});
$('#voxlist').addEventListener('click',e=>{const b=e.target.closest('[data-va]');if(!b)return;const i=+b.closest('[data-v]').dataset.v,v=S.vox[i],a=b.dataset.va;if(!v)return;
  if(a==='play'){if(live)stop(true);S.play=Math.max(0,v.at-4);play();return}
  if(a==='rm'){if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='?';setTimeout(()=>{b.dataset.sure='';b.textContent='✕'},2500);return}snap();S.vox.splice(i,1);renderVox();drawOv();changed();return}
  snap();const beat=60/v.bpm;if(a==='half')v.bpm=+(v.bpm/2).toFixed(2);if(a==='dbl')v.bpm=+(v.bpm*2).toFixed(2);if(a==='here')v.at=Math.max(0,Math.round(live?livePos():S.play));
  if(a==='b-')v.offset-=beat;if(a==='b+')v.offset+=beat;if(a==='f-')v.offset-=0.01;if(a==='f+')v.offset+=0.01;if(a==='k-')v.semi=Math.max(-6,(v.semi||0)-1);if(a==='k+')v.semi=Math.min(6,(v.semi||0)+1);if(a==='mute')v.mute=!v.mute;
  renderVox();drawOv();changed();restart()});
$('#voxlist').addEventListener('change',e=>{const f=e.target.dataset.vf;if(!f)return;const v=S.vox[+e.target.closest('[data-v]').dataset.v];if(!v)return;snap();const x=+e.target.value;
  if(f==='bpm'&&x>40&&x<400)v.bpm=x;if(f==='fin'&&x>=0)v.fin=x;if(f==='fout'&&x>=0)v.fout=x;if(f==='from'&&x>=1)v.from=x-1;if(f==='loopLen'&&x>0)v.loopLen=x;if(f==='reps'&&x>=1)v.reps=Math.round(x);if(f==='at'&&x>=0)v.at=x;if(f==='len')v.len=x>0?x:null;if(f==='gain')v.gain=x/100;renderVox();drawOv();changed();restart()});
// ---------- my presets: a transition's shape (length, rows, points, loops) saved by name, usable on any pair and in any mix ----------
let MYP=[];try{MYP=JSON.parse(localStorage.getItem('mixlab_mypresets')||'[]')}catch(e){}
let mpOpen=false;const saveMyp=()=>{try{localStorage.setItem('mixlab_mypresets',JSON.stringify(MYP))}catch(e){}dbPut('kv',MYP,'mypresets')};
function applyMyp(k,id){const m=MYP.find(x=>x.id===id),B=S.songs[k];if(!m||!B)return;keepCustom(k);snap();const d=JSON.parse(JSON.stringify(m.d));d.entry=B.entry;d.inBar=B.inBar;d.lmode=null;trApply(k,d);B.mypre=id;B.vcur=-1;fitView();changed();toast('Applied your preset ★ '+m.name+'.')}
$('#presets').addEventListener('click',e=>{const b=e.target.closest('[data-mp],[data-mps],[data-mpd]');if(!b)return;e.stopImmediatePropagation();const k=curIn();if(k==null)return;
  if(b.dataset.mp)return applyMyp(k,b.dataset.mp);
  if(b.dataset.mps){mpOpen=!mpOpen;renderTr();if(mpOpen){$('#mpName').value='My preset '+(MYP.length+1);$('#mpName').select()}return}
  if(b.dataset.mpd){if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='Tap again to delete';setTimeout(()=>{b.dataset.sure='';renderTr()},2500);return}MYP=MYP.filter(m=>m.id!==b.dataset.mpd);S.songs.forEach(s=>{if(s.mypre===b.dataset.mpd)s.mypre=null});saveMyp();renderTr();toast('Preset deleted.')}},true);
$('#mpOk').onclick=()=>{const k=curIn();if(k==null)return;const n=$('#mpName').value.trim()||'My preset '+(MYP.length+1),d=JSON.parse(JSON.stringify(trData(k)));delete d.entry;delete d.inBar;d.lmode=null;
  const ex=MYP.find(m=>m.name===n);if(ex)ex.d=d;else MYP.push({id:uid(),name:n,d});S.songs[k].mypre=(ex||MYP[MYP.length-1]).id;saveMyp();mpOpen=false;renderTr();toast('Saved ★ '+n+'. It shows up on every transition, in every mix.')};
$('#mpName').addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter')$('#mpOk').click();if(e.key==='Escape'){mpOpen=false;renderTr()}});
$('#mpNo').onclick=()=>{mpOpen=false;renderTr()};
$('#keepRow').onclick=e=>{const b=e.target.closest('[data-keep]');if(!b)return;const u=b.dataset.keep;S.extra=S.extra||[];S.extra=S.extra.includes(u)?S.extra.filter(x=>x!==u):S.extra.concat(u);renderTr();resize();toast(S.extra.includes(u)?'Added as an extra row: edit its points in Fine-tune (it can\'t be slid from here).':'Row hidden.')};
$('#extras').onclick=e=>{if(e.target.closest('[data-bm]')){$('#bmono').click();renderTr();return}const b=e.target.closest('[data-x2]');if(!b)return;const k=curIn();if(k==null)return;const B=S.songs[k];snap();B.x2=Object.assign({},B.x2);B.x2[b.dataset.x2]=!B.x2[b.dataset.x2];renderTr();changed();restart()};
// ---------- copy / paste points: the current row's points inside the box, pasted onto another song or transition ----------
let PCLIP=null;
$('#cpPts').onclick=()=>{const k=curIn(),w=trWin();if(k==null||!w)return;const kk=kOfRow(selRow)??k,o=start(kk),L=S.lane;if(L==='loops')return;PCLIP={lane:L,pts:S.songs[kk].lanes[L].filter(p=>p[0]+o>=w[0]-1e-6&&p[0]+o<=w[1]+1e-6).map(p=>[p[0]+o-w[0],...p.slice(1)])};
  $('#psPts').disabled=!PCLIP.pts.length;toast(PCLIP.pts.length?'Copied '+PCLIP.pts.length+' '+LN[L].n+' points from '+S.songs[kk].name+'. Tap a song row, then Paste.':'No points on this row inside the box.')};
$('#psPts').onclick=()=>{if(!PCLIP)return;const k=curIn(),w=trWin();if(k==null||!w)return;const kk=kOfRow(selRow)??k,o=start(kk),L=S.lane==='loops'?PCLIP.lane:S.lane,len=w[1]-w[0];snap();
  const lane=S.songs[kk].lanes[L].filter(p=>p[0]+o<w[0]-1e-6||p[0]+o>w[1]+1e-6);for(const p of PCLIP.pts)if(p[0]<=len+1e-6)lane.push([p[0]+w[0]-o,...p.slice(1)]);lane.sort((a,b)=>a[0]-b[0]);S.songs[kk].lanes[L]=lane;
  markCustom(L);dirty=true;draw();changed();toast('Pasted onto '+S.songs[kk].name+' ('+LN[L].n+').')};
$('#presets').onclick=e=>{const b=e.target.closest('[data-p]');if(!b)return;const k=curIn();if(k==null)return;clearTri(k);const id=b.dataset.p;if(id==='drops'){const B=S.songs[k];if(B.lmode==='drops')return toast('These are your lined-up drops.');if(!B.dropSave)return lineUpDrops();keepCustom(k);snap();trApply(k,JSON.parse(JSON.stringify(B.dropSave)));B.lmode='drops';fitView();changed();return toast('Lined-up drops are back.')}
  if(id==='custom'){const B=S.songs[k];if(presetOf(B.tr)==='custom'&&!B.lmode)return toast('This is your custom transition.');keepCustom(k);B.lmode=null;if(!B.customSave)return toast('No custom transition yet. Change a row or fine-tune points and it is kept here.');snap();const d=JSON.parse(JSON.stringify(B.customSave));trApply(k,d);if(d.tr)B.tr=Object.assign({},d.tr);fitView();changed();return toast('Your custom transition is back.')}
  snap();setPreset(k,id);changed();toast((id==='auto'?'Auto picked '+PRESETS.find(p=>p[0]===presetOf(S.songs[k].tr))?.[1]:PRESETS.find(p=>p[0]===id)[1])+'. Press play to hear it.')};
$('#trRows').onclick=e=>{const b=e.target.closest('button');if(!b)return;const k=curIn();if(k==null)return;
  if(b.dataset.row){S.openRow=S.openRow===b.dataset.row?null:b.dataset.row;renderTr();return}
  if(b.dataset.opt){const[id,v]=b.dataset.opt.split(':');snap();setRow(k,id,v);changed();return}
  if(b.dataset.fine){const R=ROW[b.dataset.fine];S.fine=true;S.lane=R.id==='loop'?'loops':R.lanes[0];if(R.id==='loop'){const L=loopsHere();LSI=L.length?{k:L[0].k,i:L[0].i}:null}selPt=null;renderTr();fitView();draw();$('#wrap').scrollIntoView({block:'nearest'})}};
$('#fineDone').onclick=()=>{S.fine=false;selPt=null;renderTr();fitView();draw();save()};
// one tap into fine-tune from the top of the editor (opens the lane used last, Volume by default); tap again to finish
$('#fineTog').onclick=()=>{if(S.fine)return $('#fineDone').click();S.fine=true;if(!S.lane)S.lane='vol';selPt=null;if(S.lane==='loops'){const L=loopsHere();LSI=L.length?{k:L[0].k,i:L[0].i}:null}renderTr();fitView();draw();save();$('#wrap').scrollIntoView({block:'nearest'})};
$('#kl2').onclick=()=>{snap();S.keyLock=!S.keyLock;changed()};
$('#phrase').onclick=()=>{S.phrase=!S.phrase;renderTr();save();toast(S.phrase?'Phrase snap on: songs slide in 8-bar steps that keep their phrases lined up. Your section detection may be off, so turn it off if it fights you.':'Phrase snap off.')};
$('#vround').onclick=()=>{S.vround=!S.vround;renderTr();save();toast(S.vround?'Points snap to round values: whole dB for EQ, 5% steps for the rest. Hold Alt for free.':'Points no longer snap to round values.')};
$('#follow').onclick=()=>{S.follow=!S.follow;renderTr();save();toast(S.follow?'Points now move with a song when you slide it.':'Points now stay put when you slide a song.')};
$('#heads').addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(!b)return;const k=+b.closest('[data-k]').dataset.k,s=S.songs[k],a=b.dataset.a;
  if(a==='fixkey'||a==='unsemi'){const fk=b.dataset.fk!=null?+b.dataset.fk:outOf(k),n=a==='fixkey'?fixSemi(k,fk):0;if(a==='fixkey'&&n==null)return toast('No shift of up to 3 semitones makes '+keyOf(k)+' work with '+keyOf(fk)+'. Try Fix key on the other song.');snap();const was=keyOf(k);s.semi=a==='unsemi'?0:(s.semi||0)+n;restart();renderTr();changed();return toast(a==='unsemi'?'Key shift removed.':s.name+' moved '+(s.semi>0?'up ':'down ')+Math.abs(s.semi)+' semitone'+(Math.abs(s.semi)>1?'s':'')+': '+was+' → '+keyOf(k)+'.')}s[a]=!s[a];b.classList.toggle('on',s[a]);msLive();save()});
$('#trPlay').onclick=()=>{if(live){stop();return}const w=trWin();if(!w)return;if(S.play<w[0]-8||S.play>w[1]+4)S.play=w[0]-4;play()};
function setView(v){S.view=v;if(v==='trans'&&S.sel.length<2){toast('Add at least two songs to the mix first.');S.view='arrange'}
  if(S.view!=='trans'&&document.body.classList.contains('bigtr')){document.body.classList.remove('bigtr');const be=$('#bigEd');if(be)be.textContent='⤢ Big editor'}
  $('#vArr').classList.toggle('on',S.view==='arrange');$('#vTr').classList.toggle('on',S.view==='trans');
  ['#arr','#labsec','#mixset'].forEach(q=>$(q).hidden=S.view!=='arrange');$('#tr').hidden=S.view!=='trans';$('#loopsec').hidden=true;
  loopUI();if(S.view==='trans'){renderTr();resize()}else{drawOv();renderArr()}save()}
$('#vArr').onclick=()=>{setView('arrange')};
$('#labTr').onclick=()=>{fixSel();const n=S.songs.length;if(n>=2)openTrans(1,n===3)};
$('#labArr').onclick=()=>{setView('arrange');setTimeout(()=>document.getElementById('mlHead')?.scrollIntoView({behavior:'smooth',block:'center'}),50)};
$('#vLab').onclick=()=>{setView('arrange');setTimeout(()=>document.getElementById('labsec')?.scrollIntoView({behavior:'smooth'}),50)};
$('#vTr').onclick=()=>{fixSel();setView('trans');fitView();draw()};
function openTrans(k,triple){if(!(k>0&&k<S.songs.length))return;{const B=S.songs[k];if(!(B.tlen>0)){snap();B.tlen=8;B.outU=null;B.tr={vol:'none',eq:'none',filt:'none',fx:'none',loop:'none'};syncOuts();save()}}S.sz=null;S.extra=[];
  const ids=S.songs.map(s=>s.uid);if(triple&&!ids[k+1])triple=false;syncOuts();const o=outOf(k);S.sel=triple?[ids[o],ids[k],ids[k+1]]:[ids[o],ids[k]];S.pair=0;S.fine=false;
  setView('trans');fitView();S.play=start(k)-4;dirty=true;draw();window.scrollTo({top:0,behavior:'smooth'});
}
$('#trBack').onclick=()=>setView('arrange');
$('#trPrev').onclick=()=>{const k=selIdx()[1];if(k>1)openTrans(k-1)};
$('#trNext').onclick=()=>{const ix=selIdx(),k=ix[ix.length-1];if(k<S.songs.length-1)openTrans(k+1)};
function renderAll(){if(S.view==='trans')renderTr();else{renderArr();drawOv()}mixUI();renderLib();renderVox();renderMarks()}
function rowsPanel(){
  const ix=selIdx();
  $('#rows').innerHTML=ix.map(k=>{const s=S.songs[k];return `<div class="rowc" style="--sc:${COLS[k%3]}" data-k="${k}">
    <div><b>${esc(s.name)}</b> <span class="hint" data-st="${k}"></span></div>
    <div class="tools"><label class="hint" style="margin:0">BPM</label><input type="number" step="0.01" value="${s.bpm}" data-f="bpm"><button class="xs" data-a="half">½×</button><button class="xs" data-a="dbl">2×</button><button class="xs" data-a="bar1" title="Put the playhead on a downbeat (the first beat of a bar) in this song, then tap">Playhead = a bar start</button>
    <label class="hint" style="margin:0">Beat grid</label><button class="xs" data-a="nb-">◀ beat</button><button class="xs" data-a="nb+">beat ▶</button><button class="xs" data-a="nf-">◀ 10ms</button><button class="xs" data-a="nf+">10ms ▶</button>
    <label class="hint" style="margin:0">Volume dB</label><input type="number" step="0.5" min="-24" max="12" value="${s.gainDb||0}" data-f="gainDb" style="width:70px">
    <label class="hint" style="margin:0">EQ low / mid / high dB</label><input type="number" step="1" min="-15" max="9" value="${s.eqL||0}" data-f="eqL" style="width:60px"><input type="number" step="1" min="-15" max="9" value="${s.eqM||0}" data-f="eqM" style="width:60px"><input type="number" step="1" min="-15" max="9" value="${s.eqH||0}" data-f="eqH" style="width:60px">
    <label class="hint" style="margin:0">Fade in / out (bars)</label><input type="number" step="1" min="0" value="${s.fin||0}" data-f="fin" style="width:60px"><input type="number" step="1" min="0" value="${s.fout||0}" data-f="fout" style="width:60px">
    <label class="hint" style="margin:0">Key shift</label><button class="xs" data-a="semi-">−1</button><span class="hint" style="margin:0">${s.semi?(s.semi>0?'+':'')+s.semi:'0'} → ${esc(keyOf(k)||'?')}</span><button class="xs" data-a="semi+">+1</button>
    <label class="hint" style="margin:0">Starts from its bar</label><input type="number" step="1" value="${s.inBar}" data-f="inBar"></div></div>`}).join('');
  rowsStatus();
}

function rowsStatus(){
  document.querySelectorAll('[data-st]').forEach(el=>{const k=+el.dataset.st,s=S.songs[k];if(!s)return;const rc=recOf(k),r=ratio(k),pct=(r-1)*100,q=STAT.get(s.uid);
    let t=`Key ${keyOf(k)||'?'}${rc?.key?' ('+keyName(k)+')':''} · ${rc?.lufs!=null?rc.lufs+' LUFS':''}`;
    if(Math.abs(r-1)>1e-4)t+=` · tempo ${pct>0?'+':''}${pct.toFixed(1)}%`+(S.keyLock?(q!=null?` · key lock preparing ${Math.round(q*100)}%`:''):' · pitch follows tempo');
    if(k>0&&keyOf(k)&&keyOf(outOf(k))){const kr=keyRel(keyOf(outOf(k)),keyOf(k));t+=' · with the song before: '+kr.l+' ('+kr.tip.toLowerCase()+')'}
    el.textContent=t});
}
$('#rows').addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(!b)return;const k=+b.closest('[data-k]').dataset.k,s=S.songs[k],a=b.dataset.a;
  snap();const beat=60/s.bpm;
  if(a==='semi-'||a==='semi+'){s.semi=Math.max(-6,Math.min(6,(s.semi||0)+(a==='semi+'?1:-1)));rowsPanel();renderTr();restart();changed();return}
  if(a==='bar1'){const pb=songBarAt(segs(k),live?livePos():S.play);if(pb==null){hist.pop();return toast('Move the playhead onto '+s.name+' first.')}const fr=pb-Math.round(pb);s.offset+=fr*sBar(k);keepGrid(k);rowsPanel();changed();return toast('Beat grid moved by '+Math.round(fr*sBar(k)*1000)+' ms: the playhead is now on a bar start of '+s.name+'.')}
  if(a==='half')s.bpm=+(s.bpm/2).toFixed(2);if(a==='dbl')s.bpm=+(s.bpm*2).toFixed(2);
  if(a==='nb-')s.offset-=beat;if(a==='nb+')s.offset+=beat;if(a==='nf-')s.offset-=0.01;if(a==='nf+')s.offset+=0.01;
  keepGrid(k);rowsPanel();changed()});
$('#rows').addEventListener('change',e=>{const f=e.target.dataset.f;if(!f)return;const k=+e.target.closest('[data-k]').dataset.k,s=S.songs[k],v=+e.target.value;snap();
  if(f==='bpm'&&v>40&&v<300){s.bpm=v;keepGrid(k)}if(f==='inBar')s.inBar=Math.round(v)||0;if(['gainDb','eqL','eqM','eqH'].includes(f))s[f]=Math.max(-24,Math.min(12,v||0));if(f==='fin'||f==='fout')s[f]=Math.max(0,v||0);rowsPanel();changed();restart()});
function keepGrid(k){const s=S.songs[k],r=LIB.get(s.songId);if(!r)return;r.bpm=s.bpm;r.offset=s.offset;if(!r.demo)dbPut('songs',r);S.songs.forEach(x=>{if(x.songId===s.songId){x.bpm=s.bpm;x.offset=s.offset}})}
function msLive(){if(live)S.songs.forEach((s,k)=>{const N=live.g.chains.get(s.uid);if(N)N.ms.gain.setTargetAtTime(audible(k)?1:0,actx.currentTime,0.01)});dirty=true;draw();drawOv()}

// versions (A/B) of the current transition
function trData(k){
  const X=start(k),L=S.songs[k].tlen,o=outOf(k),so=start(o),A=S.songs[o],B=S.songs[k],inW=(abs)=>abs>=X-1e-6&&abs<=X+L+1e-6;
  const pick=(s,st)=>Object.fromEntries(KEYS.map(q=>[q,s.lanes[q].filter(p=>inW(p[0]+st)).map(p=>[p[0]+st-X,...p.slice(1)])]));
  return{tr:Object.assign({},B.tr),inBar:B.inBar,lmode:B.lmode||null,entry:B.entry,tlen:L,out:pick(A,so),inn:pick(B,X),lo:A.loops.filter(l=>inW(l.at+so)).map(l=>({at:l.at+so-X,pat:l.pat,after:l.after})),li:B.loops.filter(l=>inW(l.at+X)).map(l=>({at:l.at+X-X,pat:l.pat,after:l.after}))};
}
function trApply(k,d){
  const o=outOf(k),A=S.songs[o],B=S.songs[k];
  const X0=start(k),L0=B.tlen,inW0=abs=>abs>=X0-1e-6&&abs<=X0+L0+1e-6,so=start(o);
  for(const q of KEYS){A.lanes[q]=A.lanes[q].filter(p=>!inW0(p[0]+so));B.lanes[q]=B.lanes[q].filter(p=>!inW0(p[0]+X0))}
  A.loops=A.loops.filter(l=>!inW0(l.at+so));B.loops=B.loops.filter(l=>!inW0(l.at+X0));
  B.entry=d.entry;B.tlen=d.tlen;if(d.tr)B.tr=Object.assign({},d.tr);if(d.inBar!=null)B.inBar=d.inBar;B.lmode=d.lmode||null;const X=start(k),so2=start(o);
  for(const q of KEYS){A.lanes[q].push(...d.out[q].map(p=>[p[0]+X-so2,...p.slice(1)]));A.lanes[q].sort((a,b)=>a[0]-b[0]);B.lanes[q].push(...d.inn[q].map(p=>p.slice()));B.lanes[q].sort((a,b)=>a[0]-b[0])}
  A.loops.push(...d.lo.map(l=>({at:l.at+X-so2,pat:l.pat,after:l.after})));B.loops.push(...d.li.map(l=>({at:l.at,pat:l.pat,after:l.after})));
}
function versUI(){const k=curIn();if(k==null)return;const B=S.songs[k];
  $('#vers').innerHTML=B.vers.map((v,i)=>`<button class="sm ${B.vcur===i?'on':''}" data-v="${i}">${esc(v.name)}</button>`).join('')||'<span class="hint" style="margin:0">none saved yet</span>';
  $('#vUpd').hidden=!(B.vcur>=0&&B.vers[B.vcur]);if(!$('#vUpd').hidden)$('#vUpd').textContent='Update '+B.vers[B.vcur].name}
$('#vers').onclick=e=>{const b=e.target.closest('[data-v]');if(!b)return;const k=curIn(),B=S.songs[k],i=+b.dataset.v;snap();trApply(k,JSON.parse(JSON.stringify(B.vers[i].data)));B.vcur=i;changed();toast('Switched to '+B.vers[i].name+'.')};
$('#vSave').onclick=()=>{const k=curIn();if(k==null)return;const B=S.songs[k];snap();B.vers.push({name:'V'+(B.vers.length+1),t:Date.now(),data:trData(k)});B.vcur=B.vers.length-1;changed();toast('Saved as '+B.vers[B.vcur].name+'. Make changes, then switch between versions to compare.')};
$('#vUpd').onclick=()=>{const k=curIn();const B=S.songs[k];if(!(B.vcur>=0))return;snap();B.vers[B.vcur].data=trData(k);B.vers[B.vcur].t=Date.now();changed();toast('Updated '+B.vers[B.vcur].name+'.')};

// ---------- editor canvas ----------
const cv=$('#cv'),cx=cv.getContext('2d');let W=0,H=0,dpr=1,dirty=true;const layer=document.createElement('canvas'),lx=layer.getContext('2d');
const RU=26;
function resize(){dpr=window.devicePixelRatio||1;W=cv.clientWidth;H=cv.clientHeight;if(!W)return;cv.width=layer.width=W*dpr;cv.height=layer.height=H*dpr;dirty=true;draw()}
new ResizeObserver(resize).observe(cv);
const xOf=t=>(t-S.va)/(S.vb-S.va)*W,tOf=x=>S.va+x/W*(S.vb-S.va);
// rows in Transitions: the songs of the transition, plus earlier songs that are still playing and were added for another drop (S.extra)
const extraIdx=()=>{const ix=selIdx();return(S.extra||[]).map(u=>S.songs.findIndex(s=>s.uid===u)).filter(k=>k>=0&&!ix.includes(k))};
const rowIdx=()=>selIdx().concat(extraIdx());
const nRows=()=>Math.max(1,rowIdx().length);
const rowG=r=>{const h=(H-RU)/nRows();return{y0:RU+r*h,h}};
const rowAt=y=>Math.max(0,Math.min(nRows()-1,Math.floor((y-RU)/((H-RU)/nRows()))));
const LNc=()=>LN[S.lane==='loops'?'vol':S.lane];
function yOf(r,v){const{y0,h}=rowG(r),L=LNc();return y0+12+(1-(v-L.lo)/(L.hi-L.lo))*(h-22)}
function vOf(r,y){const{y0,h}=rowG(r),L=LNc();const v=L.hi-(y-y0-12)/(h-22)*(L.hi-L.lo);return Math.max(L.lo,Math.min(L.hi,v))}
function drawLayer(){
  const c=lx;c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
  const ix=rowIdx(),st=starts(),ppb=W/(S.vb-S.va),ck=curIn();
  ix.forEach((k,r)=>{
    const s=S.songs[k],{y0,h}=rowG(r),col=COLS[k%3],mid=y0+h/2+3,sg=segs(k),rc=recOf(k),sec=secOf(k);
    c.fillStyle='#0f1219';c.fillRect(0,y0+1,W,h-2);
    if(rc&&rc.pf){
      const p={f:rc.pf,l:rc.pl,rate:100},sb=sBar(k),step=(S.vb-S.va)/W,A=h/2-10;
      for(let x=0;x<W;x++){
        const t=tOf(x);let b=songBarAt(sg,t),pre=false;if(b===null){if(!sg.length||t>=sg[0].t0)continue;b=sg[0].sb-(sg[0].t0-t);pre=true}
        if(SHOWSEC&&sec.length){const lab=secAt(sec,b);if(lab){c.fillStyle=SECC[lab];c.fillRect(x,y0+2,1,5)}}
        const sec2=s.offset+b*sb;if(sec2<0)continue;const i0=Math.floor(sec2*p.rate),i1=Math.max(i0+1,Math.floor((sec2+step*sb)*p.rate));
        let mf=0,ml=0;for(let q=i0;q<i1&&q<p.f.length;q++){if(p.f[q]>mf)mf=p.f[q];if(p.l[q]>ml)ml=p.l[q]}
        const vol=pre?0:lv(s.lanes.vol,1,t-st[k]),bass=lv(s.lanes.low,1,t-st[k]);c.globalAlpha=pre?0.16:0.28+0.72*vol;
        c.fillStyle=col;const hf=Math.min(1,mf*0.9)*A;c.fillRect(x,mid-hf,1,hf*2);
        c.fillStyle=bass>0.5?'#f3ead8':'#7d7566';const hl=Math.min(1,ml*1.3)*A*0.85;c.fillRect(x,mid-hl,1,hl*2);c.globalAlpha=1;
      }
      for(const g of sg)if(g.loop){const x0=xOf(g.t0),x1=xOf(g.t1);if(x1<0||x0>W)continue;c.fillStyle='rgba(47,224,138,0.14)';c.fillRect(x0,y0+8,x1-x0,h-9);c.strokeStyle='#2fe08a';c.lineWidth=1;c.strokeRect(x0+0.5,y0+8.5,x1-x0-1,h-10);if(x1-x0>18){c.fillStyle='#2fe08a';c.font='600 11px Inter';c.fillText(fmtB(g.loop),x0+4,y0+21)}}
      if(S.fine&&S.lane==='loops'&&LSI&&LSI.k===k){const l=s.loops[LSI.i];if(l){const a0=xOf(st[k]+l.at),a1=xOf(st[k]+l.at+loopTot(l));c.strokeStyle='#eafff4';c.lineWidth=2;c.strokeRect(a0+1,y0+7,Math.max(4,a1-a0-2),h-8);c.lineWidth=1}}
    }
    if(!audible(k)){c.fillStyle='rgba(12,14,19,0.6)';c.fillRect(0,y0,W,h)}
  });
  const bstep=ppb<6?16:ppb<14?4:1;
  for(let b=Math.floor(S.va/bstep)*bstep;b<=S.vb;b+=bstep){const x=Math.round(xOf(b))+0.5;c.strokeStyle=b%16===0?'rgba(255,255,255,0.22)':b%4===0?'rgba(255,255,255,0.11)':'rgba(255,255,255,0.05)';c.lineWidth=1;c.beginPath();c.moveTo(x,RU);c.lineTo(x,H);c.stroke()}
  // the transition boxes
  ix.forEach((k,r)=>{if(r===0)return;const s=S.songs[k];if(!(s.tlen>0))return;const x0=xOf(st[k]),x1=xOf(st[k]+s.tlen),cur=k===ck;
    if(cur&&!S.fine){c.fillStyle='rgba(12,14,19,0.42)';if(x0>0)c.fillRect(0,RU,x0,H-RU);if(x1<W)c.fillRect(x1,RU,W-x1,H-RU)}
    c.strokeStyle=cur?'#ffffff':'rgba(255,255,255,0.35)';c.lineWidth=cur?2:1.5;rr(c,x0+1,RU+3,x1-x0-2,H-RU-6,10);c.stroke();
    if(cur){c.fillStyle='#fff';const hy=(RU+H)/2-20;for(const hx of [x0+1,x1-1]){if(hx<-6||hx>W+6)continue;rr(c,hx-5,hy,10,40,5);c.fill()}}});
  // automation lines: simple mode shows volume and bass like Spotify, fine-tune shows the chosen lane with its points
  const lanes=S.fine?(S.lane==='loops'?[]:[S.lane]):['vol','low'];
  for(const q of lanes){const L=LN[q];
    ix.forEach((k,r)=>{
      const pts=S.songs[k].lanes[q],{y0,h}=rowG(r),o=st[k],Y=v=>y0+12+(1-(v-L.lo)/(L.hi-L.lo))*(h-22);
      c.save();c.beginPath();c.rect(0,y0,W,h);c.clip();
      c.strokeStyle=L.c;c.lineWidth=S.fine?2:2.5;c.globalAlpha=S.fine?1:0.95;c.beginPath();
      c.moveTo(0,Y(lv(pts,L.d,S.va-o)));for(const[x,y]of lanePath(pts))c.lineTo(xOf(x+o),Y(y));c.lineTo(W,Y(lv(pts,L.d,S.vb-o)));c.stroke();c.globalAlpha=1;
      if(S.fine){
        if(L.lo<0){c.strokeStyle='rgba(255,255,255,0.15)';c.setLineDash([4,4]);c.beginPath();c.moveTo(0,Y(0));c.lineTo(W,Y(0));c.stroke();c.setLineDash([])}
        for(const pt of pts){const x=xOf(pt[0]+o),y=Y(pt[1]);if(x<-10||x>W+10)continue;const tw=twinOf(pts,pt);c.beginPath();c.arc(x,y,pt===selPt?8:tw?5:6,0,7);c.fillStyle=pt===selPt?'#fff':'#0c0e13';c.fill();c.lineWidth=2;c.strokeStyle=L.c;c.stroke()}
        for(const[a,b]of steps(pts)){const x=xOf(a[0]+o);if(x<-10||x>W+10)continue;const y=(Y(a[1])+Y(b[1]))/2;c.fillStyle=selPt===a||selPt===b?'#fff':L.c;c.fillRect(x-7,y-7,14,14);c.strokeStyle='#0c0e13';c.lineWidth=2;c.strokeRect(x-7,y-7,14,14)}}
      c.restore();
    });
  }
  if(S.fine){const seen=new Map();ix.forEach((k,r)=>{const o=st[k];for(const q of KEYS)for(const pt of S.songs[k].lanes[q]){const key=(pt[0]+o).toFixed(4);if(!seen.has(key))seen.set(key,new Set());seen.get(key).add(r)}});
    c.strokeStyle='rgba(255,255,255,0.45)';c.lineWidth=1;c.setLineDash([4,5]);for(const[key,rs]of seen){if(rs.size<2)continue;const x=xOf(+key);if(x<0||x>W)continue;c.beginPath();c.moveTo(x,RU);c.lineTo(x,H);c.stroke()}c.setLineDash([])}
  ix.forEach((k,r)=>{const{y0,h}=rowG(r);const s=S.songs[k];c.font='700 12px Inter';const t=(k+1)+'. '+s.name.slice(0,40)+(!audible(k)?' · muted':s.solo?' · solo':'');const tw=c.measureText(t).width;c.fillStyle='rgba(12,14,19,.7)';c.fillRect(6,y0+h-24,tw+8,18);c.fillStyle=COLS[k%3];c.fillText(t,10,y0+h-10)});
  c.fillStyle='#151922';c.fillRect(0,0,W,RU-1);
  for(let b=Math.floor(S.va/bstep)*bstep;b<=S.vb;b+=bstep){const x=xOf(b);if(b%4===0||ppb>40){c.fillStyle=b%16===0?'#e9edf4':'#8c95a8';c.font=(b%16===0?'600 ':'')+'11px Inter';c.fillText(String(b),x+3,17)}}
  const lw=loopWin();if(lw){c.fillStyle='rgba(47,224,138,0.7)';c.fillRect(xOf(lw[0]),RU-4,xOf(lw[1])-xOf(lw[0]),3)}
}
function draw(){
  if(S.view!=='trans'){posText(livePos());return}
  if(!W)return;if(dirty){drawLayer();dirty=false}
  cx.setTransform(1,0,0,1,0,0);cx.clearRect(0,0,cv.width,cv.height);cx.drawImage(layer,0,0);
  cx.setTransform(dpr,0,0,dpr,0,0);const p=livePos(),x=xOf(p);
  cx.fillStyle='#2fe08a';cx.fillRect(x-1,0,2,H);cx.beginPath();cx.moveTo(x-6,0);cx.lineTo(x+6,0);cx.lineTo(x,8);cx.fill();
  if(guide!=null){const gx=xOf(guide);cx.strokeStyle='#ffffff';cx.lineWidth=1.5;cx.setLineDash([6,5]);cx.beginPath();cx.moveTo(gx,RU);cx.lineTo(gx,H);cx.stroke();cx.setLineDash([]);cx.fillStyle='#fff';cx.font='700 11px Inter';cx.fillText('lined up · bar '+(+guide.toFixed(2)),gx+5,RU+14)}
  if(HOV&&S.fine&&S.lane!=='loops'&&HOV.y>RU){const hx=HOV.x,t=tOf(hx),r=rowAt(HOV.y),k=kOfRow(r),L=LN[S.lane];
    cx.strokeStyle='rgba(255,255,255,.75)';cx.lineWidth=1;cx.setLineDash([3,3]);cx.beginPath();cx.moveTo(hx,RU);cx.lineTo(hx,H);cx.stroke();
    if(k!=null){const{y0,h}=rowG(r);cx.beginPath();cx.moveTo(0,HOV.y);cx.lineTo(W,HOV.y);cx.stroke()}cx.setLineDash([]);
    const lines=['bar '+(+t.toFixed(2))];if(k!=null){const s2=S.songs[k],cur=lv(s2.lanes[S.lane],L.d,t-start(k));lines.push('pointer: '+fmtV(S.lane,vOf(r,HOV.y)));lines.push('line now: '+fmtV(S.lane,cur))}
    cx.font='600 11px Inter';const tw=Math.max(...lines.map(l=>cx.measureText(l).width))+12,bx=hx+tw+14>W?hx-tw-8:hx+8,by=Math.max(RU+4,Math.min(H-lines.length*15-10,HOV.y-lines.length*15-8));
    cx.fillStyle='rgba(12,14,19,.88)';cx.fillRect(bx,by,tw,lines.length*15+8);cx.fillStyle='#fff';lines.forEach((l,i)=>cx.fillText(l,bx+6,by+16+i*15))}
  posText(p);drawMini();if(typeof trSbU==='function')trSbU();
  const w=trWin(),bp=$('#trPlay');if(w&&!S.fine){const cxp=(xOf(w[0])+xOf(w[1]))/2;bp.hidden=cxp<24||cxp>W-24;bp.style.left=(cxp-26)+'px';bp.style.top=((RU+H)/2-26)+'px';bp.textContent=live?'■':'▶';bp.setAttribute('aria-label',live?'Stop':'Play the transition on a loop')}else bp.hidden=true;
}
function fitView(){const w=trWin();if(!w)return;const ix=selIdx();
  if(ix.length>2&&S.fine){const a=start(ix[1])-6,b=start(ix[2])+S.songs[ix[2]].tlen+6;S.va=a;S.vb=Math.max(a+8,b)}
  else{const[a,b]=baseWin(w);S.va=a;S.vb=b;if(!S.fine&&S.sz&&S.sz.z>1){const bw=b-a,nw=bw/S.sz.z;S.va=a+S.sz.f*(bw-nw);S.vb=S.va+nw}}dirty=true}
function baseWin(w){const L=Math.max(4,w[1]-w[0]),pad=Math.max(6,L*0.45);return[w[0]-pad,w[1]+pad]}
// simple mode zoom: the view may zoom into the static frame's area (up to 16x) but never past it; S.sz remembers zoom + position
function clampSz(){const w=trWin();if(!w)return;const[a,b]=baseWin(w),bw=b-a;let nw=Math.max(bw/16,Math.min(bw,S.vb-S.va)),va=Math.max(a,Math.min(b-nw,S.va));
  S.va=va;S.vb=va+nw;S.sz=nw>=bw-1e-6?null:{z:bw/nw,f:(va-a)/(bw-nw)};szUI();dirty=true;draw()}
function szUI(){const z=S.sz?S.sz.z:1;$('#szTxt').textContent=z>1.05?'Zoom '+(z<10?z.toFixed(1):Math.round(z))+'×':'Zoom';$('#szFit').hidden=!(z>1.05)}
function zoomSimple(f,c){zoom(f,c);clampSz()}
$('#szi').onclick=()=>{const p=live?livePos():S.play,c=p>=S.va&&p<=S.vb?p:trWin()?.[0];zoomSimple(0.5,c)};
$('#szo').onclick=()=>zoomSimple(2);
$('#szFit').onclick=()=>{S.sz=null;fitView();szUI();draw()};

$('#toTr').onclick=()=>{const w=trWin();if(!w)return;seekTo(w[0]-4);const ww=S.vb-S.va;S.va=w[0]-6;S.vb=S.va+ww;dirty=true;draw()};

// overview strip in the editor
const mini=$('#mini'),mx=mini.getContext('2d');
function mRange(){return[Math.min(-4,S.va),Math.max(mixEnd()+4,S.vb)]}
function drawMini(){
  const w=mini.clientWidth,h=mini.clientHeight;if(!w)return;mini.width=w*dpr;mini.height=h*dpr;mx.setTransform(dpr,0,0,dpr,0,0);
  const[a,b]=mRange(),X=t=>(t-a)/(b-a)*w;mx.fillStyle='#0f1219';mx.fillRect(0,0,w,h);
  const SLm=slots();S.songs.forEach((s,k)=>{const g=segs(k);if(!g.length)return;const sel=S.sel.includes(s.uid);mx.fillStyle=COLS[k%3]+(sel?'ee':'55');mx.fillRect(X(g[0].t0),3+SLm.of[k]*((h-6)/SLm.n),X(g[g.length-1].t1)-X(g[0].t0),(h-6)/SLm.n-1)});
  mx.strokeStyle='#e9edf4';mx.lineWidth=2;mx.strokeRect(X(S.va)+1,1,Math.max(4,X(S.vb)-X(S.va)-2),h-2);
  mx.fillStyle='#2fe08a';mx.fillRect(X(livePos())-1,0,2,h);
}
const miniGo=e=>{const r=mini.getBoundingClientRect(),[a,b]=mRange(),t=a+(e.clientX-r.left)/r.width*(b-a),w=S.vb-S.va;S.va=t-w/2;S.vb=S.va+w;dirty=true;draw()};
mini.addEventListener('pointerdown',e=>{mini.setPointerCapture(e.pointerId);miniGo(e)});
mini.addEventListener('pointermove',e=>{if(mini.hasPointerCapture(e.pointerId))miniGo(e)});

// ---------- editing ----------
let guide=null;
function alignAt(xpx,exceptK){const ix=rowIdx();let best=null,bd=5;ix.forEach(kk=>{if(kk===exceptK)return;const o=start(kk),s2=S.songs[kk];for(const q of KEYS)for(const p of s2.lanes[q]){const d=Math.abs(xOf(p[0]+o)-xpx);if(d<bd){bd=d;best=p[0]+o}}});return best}
let selPt=null,selRow=0,drag=null,ptrs=new Map(),lastTap={t:0,pt:null};
const snapv=()=>+$('#snap').value;const sn=t=>Math.round(t/snapv())*snapv();
let hardCut=false;
$('#curve').onchange=e=>{if(!selPt)return;snap();const v=e.target.value;if(v)selPt[2]=v;else selPt.length=2;markCustom(S.lane);dirty=true;draw();changed();toast(v?'The line into this point is now '+e.target.selectedOptions[0].text.toLowerCase()+'.':'Straight line.')};
$('#step').onclick=()=>{hardCut=!hardCut;$('#step').textContent='Hard cut: '+(hardCut?'on':'off');$('#step').classList.toggle('on',hardCut)};
function twinOf(pts,pt){const k=pts.indexOf(pt);return(k>0&&pts[k-1][0]===pt[0])?pts[k-1]:(k<pts.length-1&&pts[k+1][0]===pt[0])?pts[k+1]:null}
function steps(pts){const o=[];for(let k=1;k<pts.length;k++)if(pts[k][0]===pts[k-1][0])o.push([pts[k-1],pts[k]]);return o}
const kOfRow=r=>rowIdx()[r];
function hit(r,x,y){
  const k=kOfRow(r),pts=S.songs[k].lanes[S.lane],o=start(k);
  for(const[a,b]of steps(pts)){const hx=xOf(a[0]+o),hy=(yOf(r,a[1])+yOf(r,b[1]))/2;if(Math.abs(hx-x)<14&&Math.abs(hy-y)<14)return{kind:'step',pts:[a,b],pt:b}}
  let best=null,bd=20;for(const pt of pts){const d=Math.hypot(xOf(pt[0]+o)-x,yOf(r,pt[1])-y);if(d<bd){bd=d;best=pt}}
  if(!best)return null;const tw=twinOf(pts,best);return tw?{kind:'end',pt:best,pts:[best,tw]}:{kind:'pt',pt:best,pts:[best]};
}
// round values: EQ to whole dB, everything else to 5% steps (filter: 5% either way)
const dbToV=db=>db>=-0.01?1:1-Math.pow(-db/40,1/1.3);
function vround(q,v){if(['low','mid','high'].includes(q)){if(v>=0.999)return 1;const db=Math.round(eqdb(v));return db<=-40?0:dbToV(db)}return Math.round(v*20)/20}
function vsnap(v,free){if(free)return v;if(S.vround)return vround(S.lane,v);const L=LN[S.lane],r=L.hi-L.lo,mid=L.lo<0?0:(L.lo+L.hi)/2;if(Math.abs(v-mid)<r*0.07)return mid;for(let q=0;q<=4;q++){const g=L.lo+r*q/4;if(Math.abs(v-g)<r*0.035)return g}return v}
const local=e=>{const r=cv.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]};
const snapT=(t,e)=>e&&e.altKey?t:sn(t);
const sortL=k=>S.songs[k].lanes[S.lane].sort((a,b)=>a[0]-b[0]);
// slide a song under the box: the first row moves the box the other way (and the view with it, so the box stays put on screen); other rows shift which part of that song plays
// phrase snapping (optional): keep both songs' 8-bar phrases in step, i.e. (entry + A.inBar - B.inBar) is a multiple of 8
const near8=(v,base)=>base+Math.round((v-base)/8)*8;
function phraseD(dr,d){if(!S.phrase)return d;const ix=selIdx(),r=dr.r,p=S.pair||0,ib=k=>S.songs[k].inBar||0;
  if(r<=p){const A=ix[r],B=ix[r+1];return dr.e[r+1]-near8(dr.e[r+1]-d,ib(B)-ib(A))}
  if(r>p+1){const A=ix[r-1],B=ix[r];return near8(dr.e[r]+d,ib(B)-ib(A))-dr.e[r]}
  const A=ix[p],B=dr.k;return dr.in0-near8(dr.in0-d,S.songs[B].entry+ib(A))}
function slide(dr,d){
  const ix=selIdx(),r=dr.r,p=S.pair||0;if(r>=ix.length)return;d=phraseD(dr,d);
  const moveEntry=(kk,tgt)=>{tgt=Math.max(0,tgt);const B=S.songs[kk];if(tgt!==B.entry)boxEdit(kk,b=>{b.entry=tgt},S.follow)};
  if(r<=p){const kk=ix[r+1];if(S.follow){const B=S.songs[kk];TRK.forEach(id=>{if(B.tr[id]!=='none'&&B.tr[id]!=='custom')B.tr[id]='custom'})}moveEntry(kk,dr.e[r+1]-d);if(!S.fine)fitView();$('#sel').textContent=S.songs[kk].name+' comes in at bar '+(+start(kk).toFixed(2))+' of the mix';return}
  if(r>p+1){const kk=ix[r];moveEntry(kk,dr.e[r]+d);$('#sel').textContent=S.songs[kk].name+' comes in at bar '+(+start(kk).toFixed(2))+' of the mix';return}
  const s=S.songs[dr.k];const want=Math.max(dr.in0-(songBars(dr.k)-4),Math.min(d,dr.in0+64)),cur=dr.in0-s.inBar,diff=want-cur;if(!diff)return;
  s.inBar-=diff;if(S.follow){for(const q of KEYS)s.lanes[q].forEach(pt=>{pt[0]+=diff});s.loops.forEach(l=>{l.at+=diff});
    guide=null;const o=start(dr.k);let fix=null,at=null;for(const q of KEYS){for(const pt of s.lanes[q]){const al=alignAt(xOf(pt[0]+o),dr.k);if(al!=null){fix=al-(pt[0]+o);at=al;break}}if(fix!=null)break}
    if(fix){s.inBar-=fix;for(const q of KEYS)s.lanes[q].forEach(pt=>{pt[0]+=fix});s.loops.forEach(l=>{l.at+=fix})}guide=at}
  $('#sel').textContent=s.inBar<0?s.name+' starts '+(+(-s.inBar).toFixed(2))+' bars into the frame':s.name+' plays from its bar '+(+s.inBar.toFixed(2))+' at the start of the frame'+(S.follow?' (points follow)':'');
}
cv.addEventListener('pointerdown',e=>{
  cv.setPointerCapture(e.pointerId);const[x,y]=local(e);ptrs.set(e.pointerId,{x,y});
  if(ptrs.size===2&&(S.fine||!(drag&&drag.move))){const[a,b]=[...ptrs.values()];drag={pinch:true,d0:Math.abs(a.x-b.x)||1,va:S.va,vb:S.vb,cx:tOf((a.x+b.x)/2)};return}
  if(Math.abs(x-xOf(livePos()))<9&&y<RU+40){drag={head:true};return}
  if(y<RU){drag={ruler:true,x0:x,va:S.va,vb:S.vb};return}
  const r=rowAt(y),k=kOfRow(r);if(k==null)return;const t=tOf(x);
  if(SHOWSEC&&y<rowG(r).y0+11){drag={secTap:true,r,k,x0:x};return}
  const bk=curIn(),B=S.songs[bk],ent=selIdx().map(kk=>S.songs[kk].entry);
  const base={r,k,x0:x,y0:y,t0:t,e:ent,in0:S.songs[k].inBar,va:S.va,vb:S.vb};
  if(S.fine){
    if(B&&B.tlen>0&&S.lane!=='loops'&&!hit(r,x,y)){const X0=xOf(start(bk)),X1=xOf(start(bk)+B.tlen);if(Math.abs(x-X1)<13){snap();drag={edge:'R',k:bk,t0:t,e0:B.entry,l0:B.tlen};return}if(Math.abs(x-X0)<13){snap();drag={edge:'S',k:bk,t0:t,n:0};return}}
    if(S.lane==='loops'){const hl=loopAt(k,t);if(hl!=null){LSI={k,i:hl};drag={loopMove:true,k,i:hl,t0:t,at0:S.songs[k].loops[hl].at,moved:false};renderLoopEd();dirty=true;draw();return}drag=Object.assign({tap:true,loop:true},base);return}
    const h=hit(r,x,y);
    if(h){const now=performance.now();
      if(lastTap.pt===h.pt&&now-lastTap.t<350){snap();h.pts.forEach(p=>delPt(k,p,true));markCustom(S.lane);selPt=null;showSel();changed();lastTap={t:0,pt:null};drag=null;return}
      lastTap={t:now,pt:h.pt};snap();selPt=h.pt;selRow=r;drag={h,r,k,moved:false};showSel();dirty=true;draw();return}
    drag=Object.assign({tap:true},base);return}
  if(B&&B.tlen>0){const X0=xOf(start(bk)),X1=xOf(start(bk)+B.tlen);if(Math.abs(x-X1)<14){snap();drag={edge:'R',k:bk,t0:t,e0:B.entry,l0:B.tlen};return}if(Math.abs(x-X0)<14){snap();drag={edge:'S',k:bk,t0:t,n:0};return}}
  drag=Object.assign({tap:true,simple:true},base);
});
const ix1=()=>selIdx()[1];
let HOV=null; // fine-tune guide: a vertical line at the pointer with the exact time and values
cv.addEventListener('pointermove',e=>{if(!S.fine||S.lane==='loops'){if(HOV){HOV=null;draw()}return}const[x,y]=local(e);HOV={x,y};if(!drag)draw()});
cv.addEventListener('pointerleave',()=>{if(HOV){HOV=null;draw()}});
cv.addEventListener('pointermove',e=>{if(drag)return;const bk=curIn(),B=S.songs[bk];let c='';if(B&&B.tlen>0&&S.lane!=='loops'){const[x]=local(e),X0=xOf(start(bk)),X1=xOf(start(bk)+B.tlen);if(Math.abs(x-X0)<13||Math.abs(x-X1)<13)c='ew-resize'}if(cv.style.cursor!==c)cv.style.cursor=c});
cv.addEventListener('pointermove',e=>{
  if(!ptrs.has(e.pointerId)||!drag)return;const[x,y]=local(e);ptrs.set(e.pointerId,{x,y});
  if(drag.pinch){if(ptrs.size<2)return;const[a,b]=[...ptrs.values()];const q=drag.d0/(Math.abs(a.x-b.x)||1);const w=Math.max(2,Math.min(600,(drag.vb-drag.va)*q));const f=(drag.cx-drag.va)/(drag.vb-drag.va);S.va=drag.cx-f*w;S.vb=S.va+w;if(!S.fine)return clampSz();dirty=true;draw();return}
  if(drag.head){seekTo(snapT(tOf(x),e),true);return}
  if(drag.loopMove){const raw=tOf(x)-drag.t0,d=e.altKey?raw:sn(raw);const l=S.songs[drag.k].loops[drag.i];if(!l)return;if(!drag.moved&&Math.abs(d)>1e-6){drag.moved=true;snap()}if(drag.moved){l.at=Math.max(0,+(drag.at0+d).toFixed(4));markCustom('loops');dirty=true;draw();loopSum()}return}
  if(drag.ruler){const dx=x-drag.x0;if((S.fine||S.sz)&&(Math.abs(dx)>6||drag.pan)){drag.pan=true;const w=drag.vb-drag.va;S.va=drag.va-dx/W*w;S.vb=S.va+w;if(!S.fine)return clampSz();dirty=true;draw()}return}
  const q=e.shiftKey?0.25:1;
  if(drag.edge){const d=Math.round((tOf(x)-drag.t0)/q)*q,B=S.songs[drag.k];
    if(drag.edge==='R'){const nl=Math.max(1,drag.l0+d);if(nl!==B.tlen)boxEdit(drag.k,b=>{b.tlen=nl})}
    else if(drag.edge==='S'){const want=-d,got=growStart(drag.k,want-drag.n);drag.n+=got}
    else{const dd=Math.min(d,drag.l0-1),ne=Math.max(0,drag.e0+dd);if(ne!==B.entry)boxEdit(drag.k,b=>{b.tlen=drag.l0-(ne-drag.e0);b.entry=ne})}
    drag.moved=true;dirty=true;draw();$('#sel').textContent='Transition: '+B.tlen+' bars, from bar '+(+start(drag.k).toFixed(2));$('#lenTxt').textContent=B.tlen+' bars';return}
  if(drag.box){const d=Math.round((tOf(x)-drag.t0)/q)*q,B=S.songs[drag.k];if(!drag.move&&Math.abs(x-drag.x0)>6){drag.move=true;snap()}
    if(drag.move){const ne=Math.max(0,drag.e0+d);if(ne!==B.entry)boxEdit(drag.k,b=>{b.entry=ne});dirty=true;draw();$('#sel').textContent='The transition now starts at bar '+(+start(drag.k).toFixed(2))+' of the mix'}return}
  if(drag.h){const{h,k}=drag,o=start(k);
    // a circle that is half of a step moves up/down only, until it is pulled sideways: then it breaks free of the step
    if(h.kind==='end'){if(drag.hx0==null)drag.hx0=x;if(Math.abs(x-drag.hx0)>10){h.kind='pt';h.pts=[h.pt]}}
    if(h.kind!=='end'){let ab=snapT(tOf(x),e);const al=e.altKey?null:alignAt(x,k);guide=al;if(al!=null)ab=al;let nx=ab-o;
      // circles can't overtake: a dragged circle stops at its neighbours' vertical lines
      const L=S.songs[k].lanes[S.lane],is=h.pts.map(p=>L.indexOf(p)).filter(i=>i>=0);if(is.length){const lo=L[Math.min(...is)-1],hi=L[Math.max(...is)+1];if(lo)nx=Math.max(nx,lo[0]);if(hi)nx=Math.min(nx,hi[0]);if(guide!=null&&Math.abs(guide-(nx+o))>1e-6)guide=null}
      h.pts.forEach(p=>p[0]=nx)}
    if(h.kind!=='step')h.pt[1]=vsnap(vOf(drag.r,y),e.altKey);
    drag.moved=true;sortL(k);showSel();dirty=true;draw();return}
  if(drag.tap){const dx=x-drag.x0;
    if(!drag.move&&Math.abs(dx)>8){drag.move=true;snap()}
    if(drag.move){const bp=(drag.vb-drag.va)/W*24,qq=snapQ(e,bp<0.4?0.25:bp<0.8?0.5:1),raw=(x-drag.x0)/W*(drag.vb-drag.va);const d=qq?Math.round(raw/qq)*qq:+raw.toFixed(4);slide(drag,d);dirty=true;draw()}}
});
const up=e=>{
  ptrs.delete(e.pointerId);if(!drag)return;
  if(drag.pinch){if(ptrs.size===0)drag=null;return}
  const dr=drag;drag=null;if(guide!=null){guide=null;dirty=true;draw()}
  if(dr.h){if(dr.moved){markCustom(S.lane);changed()}else hist.pop();return}
  if(dr.loopMove){if(dr.moved)changed();return}
  if(dr.edge){if(dr.moved){fitView();changed()}else hist.pop();return}
  if(dr.ruler){if(!dr.pan){const[x]=local(e);seekTo(snapT(tOf(x),e))}return}
  if(dr.secTap){const[x]=local(e);if(Math.abs(x-dr.x0)<8){const b=songBarAt(segs(dr.k),tOf(x));if(b!=null){cycleSec(dr.k,b);dirty=true;draw()}}return}
  if(dr.move){if(!S.fine)fitView();changed();return}
  const[x,y]=local(e),t=tOf(x);
  if(dr.box){seekTo(snapT(t,e));return}
  if(dr.tap){
    if(dr.loop){seekTo(snapT(t,e));return}
    if(dr.simple){const ix=selIdx();const other=ix.findIndex((kk,i)=>i>0&&i-1!==(S.pair||0)&&t>=start(kk)&&t<=start(kk)+S.songs[kk].tlen);
      if(other>0){S.pair=other-1;renderTr();return}seekTo(snapT(t,e));return}
    snap();addPt(dr.k,dr.r,snapT(t,e)-start(dr.k),vsnap(vOf(dr.r,y),e.altKey))}
};
cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
cv.addEventListener('wheel',e=>{if(!S.fine&&!e.ctrlKey&&!(S.sz&&Math.abs(e.deltaX)>Math.abs(e.deltaY)))return;e.preventDefault();const[x]=local(e);if(e.ctrlKey||Math.abs(e.deltaY)>Math.abs(e.deltaX)){zoom(Math.exp(e.deltaY*0.002),tOf(x))}else{const w=S.vb-S.va;S.va+=e.deltaX/W*w;S.vb+=e.deltaX/W*w;dirty=true;draw()}if(!S.fine)clampSz()},{passive:false});
function zoom(f,c){const w=Math.max(2,Math.min(600,(S.vb-S.va)*f));c=c??(S.va+S.vb)/2;const r=(c-S.va)/(S.vb-S.va);S.va=c-r*w;S.vb=S.va+w;dirty=true;draw()}
$('#zi').onclick=()=>zoom(0.6);$('#zo').onclick=()=>zoom(1/0.6);
let seekT=0;
function seekTo(t,dragging){t=Math.max(-8,t);if(live){if(dragging){clearTimeout(seekT);S.play=t;seekT=setTimeout(()=>{stop(true);S.play=t;play()},120);draw()}else{stop(true);S.play=t;play()}}else{S.play=t;draw();drawOv()}}
function addPt(k,r,x,v){
  const pts=S.songs[k].lanes[S.lane],L=LN[S.lane];
  if(hardCut){const before=lv(pts,L.d,x-1e-6);pts.push([x,before],[x,v]);selPt=pts[pts.length-1]}
  else{const pt=[x,v];pts.push(pt);selPt=pt}
  selRow=r;sortL(k);markCustom(S.lane);showSel();changed();
}
function delPt(k,pt,quiet){const pts=S.songs[k].lanes[S.lane];const i=pts.indexOf(pt);if(i>=0)pts.splice(i,1);if(quiet)return;markCustom(S.lane);selPt=null;showSel();changed()}
function fmtV(q,v){return q==='vol'?Math.round(v*100)+'%':q==='filt'?(Math.abs(v)<0.02?'off':v<0?'low-pass '+Math.round(-v*100)+'%':'high-pass '+Math.round(v*100)+'%'):['low','mid','high'].includes(q)?(eqdb(v)>-0.5?'0 dB':(v<=0.002?'off':eqdb(v).toFixed(1)+' dB')):Math.round(v*100)+'%'}
function showSel(){
  const el=$('#sel');$('#delpt').disabled=!selPt;$('#curve').disabled=!selPt||S.lane==='loops';$('#curve').value=(selPt&&selPt[2])||'';
  if(!selPt||S.lane==='loops'||!S.fine){el.textContent='';return}
  const k=kOfRow(selRow),L=LN[S.lane],v=selPt[1];
  const txt=fmtV(S.lane,v);
  el.textContent=(S.songs[k]?S.songs[k].name+' · ':'')+L.n+' point at bar '+(+(selPt[0]+start(k)).toFixed(3))+' → '+txt;
}
$('#delpt').onclick=()=>{if(!selPt)return;const k=kOfRow(selRow);snap();const tw=twinOf(S.songs[k].lanes[S.lane],selPt);if(tw)delPt(k,tw,true);delPt(k,selPt)};
$('#clrl').onclick=()=>{if(S.lane==='loops')return;snap();const k=curIn(),w=trWin();if(k==null)return;const ix=[outOf(k),k];
  ix.forEach(kk=>{const o=start(kk);S.songs[kk].lanes[S.lane]=S.songs[kk].lanes[S.lane].filter(p=>p[0]+o<w[0]-1e-6||p[0]+o>w[1]+1e-6)});markCustom(S.lane);selPt=null;showSel();changed();toast('Cleared '+LN[S.lane].n+' inside this transition.')};
function tabs(){const t=[...KEYS.map(k=>[k,LN[k].n,LN[k].c]),['loops','Loops','#2fe08a']];$('#tabs').innerHTML=t.map(([k,n,c])=>`<button data-l="${k}" style="--lc:${c}" class="${S.lane===k?'on':''}">${n}</button>`).join('')}
$('#tabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;S.lane=b.dataset.l;selPt=null;renderTr();save()};

// ---------- loops ----------
$('#lpre').onchange=()=>{$('#lpat').value=$('#lpre').value};
$('#ladd').onclick=()=>{
  const k=+$('#ldeck').value,at=+$('#lat').value,pat=$('#lpat').value;
  if(!parsePat(pat).length)return toast('Type loop lengths like: 4 4 2 2 1 1');
  if($('#lat').value===''||!isFinite(at))return toast('Tap a waveform in the editor to choose where the loop starts.');
  const rel=at-start(k);if(rel<0)return toast('That song is not playing yet at bar '+at+'.');
  snap();S.songs[k].loops.push({at:rel,pat:parsePat(pat).join(' ')});markCustom('loops');changed();
};
// ---------- loop editor (Fine-tune > Loops): pick a loop, move its start, build its size steps, fit it to the box ----------
let LSI=null; // selected loop {k: song index, i: index in its loops}
const LSIZES=[8,4,2,1,0.5,0.25,0.125];
const loopTot=l=>parsePat(l.pat).reduce((a,b)=>a+b,0);
const patStr=a=>a.map(x=>+(+x).toFixed(4)).join(' ');
function loopBuild(b){const out=[];for(let z=b.size;z>=b.to-1e-9;z/=2)for(let r=0;r<b.reps;r++)out.push(z);return out}
function loopGuess(l){const p=parsePat(l.pat);if(!p.length)return null;const size=p[0];let reps=1;while(reps<p.length&&p[reps]===size)reps++;const b={size,to:p[p.length-1],reps};return patStr(loopBuild(b))===patStr(p)?b:null}
function loopParams(l){const g=loopGuess(l);if(g)return g;const p=parsePat(l.pat);if(!p.length)return{size:4,to:1,reps:1};let reps=1;while(reps<p.length&&p[reps]===p[0])reps++;return{size:p[0],to:Math.min(p[0],p[p.length-1]),reps}}
function loopsHere(){const out=[];selIdx().forEach(k=>(S.songs[k].loops||[]).forEach((l,i)=>out.push({k,i,l})));return out.sort((a,b)=>(a.l.at+start(a.k))-(b.l.at+start(b.k)))}
function curLoop(){if(!LSI)return null;const s=S.songs[LSI.k],l=s&&s.loops[LSI.i];if(!l||!selIdx().includes(LSI.k)){LSI=null;return null}return l}
function loopAt(k,t){const s=S.songs[k],o=start(k);let best=null;(s.loops||[]).forEach((l,i)=>{if(t>=o+l.at&&t<=o+l.at+loopTot(l))best=i});return best}
function loopEdit(f){const l=curLoop();if(!l)return;snap();f(l,S.songs[LSI.k]);l.at=Math.max(0,+(+l.at).toFixed(4));markCustom('loops');changed()}
function loopSum(){const el=$('#loopSum');if(!el)return;const l=curLoop();if(!l)return;const k=LSI.k,a=l.at+start(k),tot=loopTot(l),bk=curIn(),B=S.songs[bk],be=start(bk)+(B.tlen||0);
  const prev=(S.songs[k].loops||[]).filter((x,i)=>i!==LSI.i&&x.at<l.at&&x.at+loopTot(x)>l.at+1e-6).length;
  el.innerHTML=`Loops from bar <b>${+a.toFixed(2)}</b> to <b>${+(a+tot).toFixed(2)}</b> of the mix (${+tot.toFixed(3)} bars). The transition ends at bar ${+be.toFixed(2)}${Math.abs(a+tot-be)<1e-3?', so it ends with the transition':a+tot>be?', so it runs '+(+(a+tot-be).toFixed(2))+' bars past it':', '+(+(be-a-tot).toFixed(2))+' bars before it'}. ${l.after==='jump'?'Then the song jumps ahead to where it would be without the loop.':'Then the song carries on from the end of the loop.'}${prev?' <span class="warn">It starts inside another loop of this song, so it is skipped. Move it.</span>':''}`;
  const ps=$('#lePat');if(ps&&document.activeElement!==ps)ps.value=l.pat;const sb=$('#leAt');if(sb)sb.textContent=+a.toFixed(2)}
function renderLoopEd(){const el=$('#loopEd');if(!el||el.hidden&&!(S.fine&&S.lane==='loops'))return;
  const L=loopsHere(),l=curLoop(),ix=selIdx(),nm=kk=>esc(S.songs[kk].name.length>22?S.songs[kk].name.slice(0,21)+'…':S.songs[kk].name);
  let h=`<div class="lrow"><label>Loops here</label>${L.map((x,n)=>`<button class="sm ${LSI&&LSI.k===x.k&&LSI.i===x.i?'on':''}" data-lsel="${x.k}:${x.i}">${n+1} · ${nm(x.k)} · bar ${+(x.l.at+start(x.k)).toFixed(2)}</button>`).join('')||'<span class="hint" style="margin:0">None yet.</span>'}<button class="sm pri" data-lnew="1">+ New loop</button></div>`;
  if(l){const b=loopGuess(l)||{size:parsePat(l.pat)[0]||4,to:null,reps:null},fb=v=>fmtB(v);
    h+=`<div class="lrow"><label>Song</label><select data-lsong aria-label="Which song loops" style="width:auto">${ix.map(kk=>`<option value="${kk}" ${kk===LSI.k?'selected':''}>${esc(S.songs[kk].name)}</option>`).join('')}</select></div>
    <div class="lrow"><label>Starts at bar</label><b id="leAt">${+(l.at+start(LSI.k)).toFixed(2)}</b><button class="sm" data-lmv="-1">−1 bar</button><button class="sm" data-lmv="-0.25">−1 beat</button><button class="sm" data-lmv="0.25">+1 beat</button><button class="sm" data-lmv="1">+1 bar</button><button class="sm" data-lto="play">At playhead</button><button class="sm" data-lto="box">At transition start</button></div>
    <div class="lrow"><label>Loop size</label>${LSIZES.map(z=>`<button class="sm ${b.size===z?'on':''}" data-lsz="${z}">${fb(z)}</button>`).join('')}</div>
    <div class="lrow"><label>Steps down to</label>${LSIZES.filter(z=>z<=b.size).map(z=>`<button class="sm ${b.to===z?'on':''}" data-lstep="${z}">${z===b.size?'no steps':fb(z)}</button>`).join('')}</div>
    <div class="lrow"><label>Each size plays</label>${[1,2,3,4,8].map(n=>`<button class="sm ${b.reps===n?'on':''}" data-lrep="${n}">×${n}</button>`).join('')}</div>
    <div class="lrow"><label>Lengths (bars)</label><input type="text" id="lePat" value="${esc(l.pat)}" aria-label="Loop pass lengths in bars"><span class="hint" style="margin:0">each number = one pass, e.g. 4 4 2 1 0.5</span></div>
    <div class="lrow"><label>After the loop</label><button class="sm ${l.after!=='jump'?'on':''}" data-laft="carry">Carry on from the loop</button><button class="sm ${l.after==='jump'?'on':''}" data-laft="jump">Jump ahead (as if it never looped)</button></div>
    <div class="lrow"><button class="sm" data-lfit="1">Fit to transition end</button><button class="sm" data-ldel="1">Delete loop</button></div>
    <div class="lsum" id="loopSum"></div>`}
  h+=`<p class="hint" style="margin:6px 0 0">Tap a green loop on the waveform to pick it and drag it to move it (snaps to the Snap setting, Alt = free). Tap anywhere else to move the playhead.</p>`;
  el.innerHTML=h;loopSum()}
// fit the selected loop so its last pass ends where the transition ends, keeping its size steps
function loopFit(l,k){const bk=curIn(),B=S.songs[bk],T=start(bk)+(B.tlen||0)-(l.at+start(k));if(T<=0.0001)return false;
  let p=parsePat(l.pat);const g=loopGuess(l);if(g)p=loopBuild(g);if(!p.length)p=[4];const tot=a=>a.reduce((x,y)=>x+y,0);
  while(p.length>1&&tot(p)>T+1e-6)p.shift();if(tot(p)>T+1e-6)p=[T];
  while(tot(p)+p[0]<=T+1e-6)p.unshift(p[0]);let gap=T-tot(p);for(const z of [...new Set(p)].sort((a,b)=>b-a))while(gap>=z-1e-6){p.splice(p.lastIndexOf(z)+1,0,z);gap-=z}
  if(gap>1e-6)p.push(+gap.toFixed(4));l.pat=patStr(p);return true}
$('#loopEd').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.lsel){const[k,i]=d.lsel.split(':').map(Number);LSI={k,i};renderLoopEd();dirty=true;draw();return}
  if(d.lnew){const bk=curIn(),k=outOf(bk)??bk,B=S.songs[bk],bs=start(bk),be=bs+(B.tlen||8);let at=S.play>=bs&&S.play<be?sn(S.play):bs;let rel=at-start(k);if(rel<0)rel=0;
    snap();const l={at:+rel.toFixed(4),pat:'4 4 2 2 1 1'};S.songs[k].loops.push(l);LSI={k,i:S.songs[k].loops.length-1};markCustom('loops');changed();return}
  if(d.laft)return loopEdit(l=>{if(d.laft==='jump')l.after='jump';else delete l.after});
  if(d.lmv)return loopEdit(l=>{l.at+=+d.lmv});
  if(d.lto)return loopEdit((l,s)=>{const t=d.lto==='play'?sn(S.play):start(curIn());l.at=t-start(LSI.k)});
  if(d.lsz)return loopEdit(l=>{const g=loopParams(l),z=+d.lsz;l.pat=patStr(loopBuild({size:z,to:Math.min(g.to,z),reps:g.reps}))});
  if(d.lstep)return loopEdit(l=>{const g=loopParams(l);l.pat=patStr(loopBuild({size:g.size,to:+d.lstep,reps:g.reps}))});
  if(d.lrep)return loopEdit(l=>{const g=loopParams(l);l.pat=patStr(loopBuild({size:g.size,to:g.to,reps:+d.lrep}))});
  if(d.lfit){const l=curLoop();if(!l)return;const c=JSON.parse(JSON.stringify(l));if(!loopFit(c,LSI.k))return toast('This loop starts after the transition ends. Move it earlier first.');return loopEdit(l=>{l.pat=c.pat})}
  if(d.ldel){const l=curLoop();if(!l)return;snap();S.songs[LSI.k].loops.splice(LSI.i,1);LSI=null;const L=loopsHere();if(L.length)LSI={k:L[0].k,i:L[0].i};markCustom('loops');changed();return}});
$('#loopEd').addEventListener('change',e=>{const t=e.target;
  if(t.dataset.lsong!=null){const nk=+t.value;if(!LSI||nk===LSI.k)return;const l=curLoop();if(!l)return;snap();const abs=l.at+start(LSI.k);S.songs[LSI.k].loops.splice(LSI.i,1);l.at=Math.max(0,+(abs-start(nk)).toFixed(4));S.songs[nk].loops.push(l);LSI={k:nk,i:S.songs[nk].loops.length-1};markCustom('loops');changed();return}
  if(t.id==='lePat'){const p=parsePat(t.value);if(!p.length)return toast('Type loop lengths like: 4 4 2 2 1 1');loopEdit(l=>{l.pat=patStr(p)})}});
$('#loopEd').addEventListener('keydown',e=>{if(e.target.id==='lePat'){e.stopPropagation();if(e.key==='Enter')e.target.blur()}});
function loopList(){
  const rows=[];selIdx().forEach(k=>S.songs[k].loops.forEach((l,i)=>{const tot=parsePat(l.pat).reduce((a,b)=>a+b,0);rows.push(`<div class="item"><div class="t"><div><b style="color:${COLS[k%3]}">${esc(S.songs[k].name)}</b></div><div class="m">bar ${+(l.at+start(k)).toFixed(2)} · ${parsePat(l.pat).map(fmtB).join(' → ')} (${tot} bars)</div></div><button class="sm" data-k="${k}" data-i="${i}">Remove</button></div>`)}));
  $('#llist').innerHTML=rows.join('')||'<p class="hint">No loops yet.</p>';
}
$('#llist').onclick=e=>{const b=e.target.closest('button');if(!b)return;snap();S.songs[+b.dataset.k].loops.splice(+b.dataset.i,1);markCustom('loops');changed()};

// ---------- transition rows and presets ----------
const ROWS=[
 {id:'vol',n:'Volume',c:'#38c6ff',lanes:['vol'],opts:[['xfade','Crossfade'],['cut','Swap in the middle'],['cutend','Swap at the end'],['chops','Step chops'],['double','Both at full'],['none','None']],note:'Crossfade brings the new song in and fades the old one out in the second half. Swaps cut on the beat. Step chops alternate the songs, shorter and shorter, like a drop swap. Both at full is for double drops.'},
 {id:'eq',n:'EQ',c:'#ffd166',lanes:['low','mid','high'],opts:[['start','Bass swap at the start'],['mid','Bass swap in the middle'],['end','Bass swap at the end'],['none','None']],note:'Only one bassline plays at a time. Pick where in the box the basslines swap.'},
 {id:'filt',n:'Filter',c:'#f15bb5',lanes:['filt'],opts:[['none','None'],['hp','High-pass out'],['lp','Low-pass in'],['both','Both']],note:'High-pass thins the old song out over the second half. Low-pass opens the new song up over the first half.'},
 {id:'fx',n:'Effects',c:'#9b7bff',lanes:['echo','verb'],opts:[['none','None'],['echo','Echo out'],['verb','Reverb tail'],['both','Echo and reverb'],['wash','Reverb wash-out'],['riser','Noise riser'],['tape','Tape stop']],note:'Echo and reverb build up on the old song over its last bars, then ring out. Wash-out drowns the old song in reverb over the second half. Noise riser sweeps white noise up into the end of the box. Tape stop slows the old song to a halt in the last bar.'},
 {id:'loop',n:'Looping',c:'#2fe08a',lanes:[],opts:[['none','None'],['l4','4-bar loop'],['lad','4 → 2 → 1'],['lad2','2 → 1 → ½'],['stut','Stutter at the end']],note:'Stutter chops the last 3 bars into ½, ¼ then ⅛ bar repeats. Loops the old song from the start of the box. A ladder halves the loop as the box goes on, so the old song rolls into the new one.'}];
const ROW=Object.fromEntries(ROWS.map(R=>[R.id,R]));const TRK=ROWS.map(R=>R.id);
const PRESETS=[['open','Both full',{vol:'none',eq:'none',filt:'none',fx:'none',loop:'none'}],['fade','Fade',{vol:'xfade',eq:'none',filt:'none',fx:'none',loop:'none'}],['bass','Bass swap',{vol:'xfade',eq:'mid',filt:'none',fx:'none',loop:'none'}],['drop','Drop swap',{vol:'chops',eq:'none',filt:'none',fx:'none',loop:'none'}],['filter','Filter blend',{vol:'xfade',eq:'mid',filt:'both',fx:'none',loop:'none'}],['echo','Echo out',{vol:'cutend',eq:'none',filt:'hp',fx:'echo',loop:'none'}],['double','Double drop',{vol:'double',eq:'start',filt:'none',fx:'none',loop:'none'}],['roll','Loop roll',{vol:'xfade',eq:'end',filt:'none',fx:'none',loop:'lad'}]];
function presetOf(tr){if(!tr)return'custom';for(const[id,,t]of PRESETS)if(TRK.every(r=>t[r]===tr[r]))return id;return'custom'}
const genIds=k=>TRK.filter(id=>S.songs[k].tr[id]!=='custom');
function loopPat(v,L){
  if(v==='l4'){const n=Math.floor(L/4);return n?Array(n).fill(4).join(' '):null}
  const sz=v==='lad'?[4,2,1]:v==='lad2'?[2,1,0.5]:null;if(!sz)return null;
  const out=[];let rem=L;[L/2,L/4,Infinity].forEach((share,i)=>{let n=Math.floor(Math.min(share,rem)/sz[i]+1e-9);while(n-->0){out.push(sz[i]);rem-=sz[i]}});
  return out.length?out.join(' '):null}
// generated rows are removed point by point (exactly what the preset made), so points of other, overlapping transitions
// on the same songs are left alone; custom rows (and generated points that can't be found any more) clear the box
function clearRows(k,ids){
  if(!(k>0))return;const o=outOf(k),A=S.songs[o],B=S.songs[k],X=start(k),E=X+B.tlen,so=start(o),inW=abs=>abs>=X-1e-6&&abs<=E+1e-6;
  const g=genRows(k,ids.filter(id=>B.tr[id]!=='custom'),true);
  const take=(arr,pts,off)=>{const out=arr.slice();for(const[x,y]of pts){const i=out.findIndex(p=>Math.abs(p[0]-(x-off))<1e-6&&Math.abs(p[1]-y)<1e-6);if(i<0)return null;out.splice(i,1)}return out};
  for(const id of ids){const gen=g&&B.tr[id]!=='custom';
    for(const q of ROW[id].lanes){let na=gen?take(A.lanes[q],g.a[q],so):null,nb=gen?take(B.lanes[q],g.b[q],X):null;
      A.lanes[q]=na||A.lanes[q].filter(p=>!inW(p[0]+so));B.lanes[q]=nb||B.lanes[q].filter(p=>!inW(p[0]+X))}
    if(id==='loop'){let ok=gen;const L2=A.loops.slice();if(gen)for(const l of g.lp){const i=L2.findIndex(m=>Math.abs(m.at-l.at)<1e-6&&m.pat===l.pat);if(i<0){ok=false;break}L2.splice(i,1)}
      A.loops=ok?L2:A.loops.filter(l=>!inW(l.at+so))}}
}
function genRows(k,ids,dry){
  if(!(k>0))return;const o=outOf(k),A=S.songs[o],B=S.songs[k],X=start(k),L=B.tlen,E=X+L,M=X+L/2,so=start(o),t=B.tr;if(!(L>0))return;
  const a=emptyLanes(),b=emptyLanes(),lp=[];
  for(const id of ids){const v=t[id];
    if(id==='vol'){
      if(v==='xfade'){b.vol=[[X,0],[X+L/4,1]];a.vol=[[M,1],[E,0]]}
      if(v==='cut'){a.vol=[[M,1],[M,0]];b.vol=[[M,0],[M,1]]}
      if(v==='cutend'){a.vol=[[E,1],[E,0]];b.vol=[[E,0],[E,1]]}
      if(v==='double'){b.vol=[[X,1]];a.vol=[[E-Math.min(2,L/2),1],[E,0]]}
      if(v==='chops'){const ch=[L/4,L/4,L/8,L/8,L/16,L/16,L/8];let tt=X,on=1;a.vol=[[X,1],[X,0]];b.vol=[[X,0],[X,1]];
        for(let i=0;i<ch.length-1;i++){tt+=ch[i];const va=on?1:0,vb=on?0:1;a.vol.push([tt,1-va],[tt,va]);b.vol.push([tt,1-vb],[tt,vb]);on=1-on}}}
    if(id==='eq'&&(v==='start'||v==='mid'||v==='end')){const tt=v==='start'?X:v==='mid'?M:E;a.low=[[tt,1],[tt,0]];b.low=[[tt,0],[tt,1]]}
    if(id==='filt'){if(v==='hp'||v==='both')a.filt=[[M,0],[E,0.75]];if(v==='lp'||v==='both')b.filt=[[X,-0.85],[M,0]]}
    if(id==='fx'){if(v==='echo'||v==='both')a.echo=[[Math.max(X,E-3),0],[Math.max(X,E-1),0.9]];if(v==='verb'||v==='both')a.verb=[[Math.max(X,E-4),0],[E,0.8]];if(v==='wash')a.verb=[[X+L/2,0],[E,1]]}
    if(id==='loop'){if(v==='stut'){const n=L>=3?3:1,pat=n===3?'1/2 1/2 1/4 1/4 1/4 1/4 '+Array(8).fill('1/8').join(' '):Array(8).fill('1/8').join(' ');lp.push({at:E-n-so,pat})}else{const pat=loopPat(v,L);if(pat)lp.push({at:X-so,pat})}}
  }
  if(dry)return{a,b,lp,so,X};A.loops.push(...lp);
  for(const q of KEYS){if(a[q].length){A.lanes[q].push(...a[q].map(p=>[p[0]-so,p[1]]));A.lanes[q].sort((x,y)=>x[0]-y[0])}if(b[q].length){B.lanes[q].push(...b[q].map(p=>[p[0]-X,p[1]]));B.lanes[q].sort((x,y)=>x[0]-y[0])}}
}
// change a transition's box (entry and/or length); generated rows are redrawn for the new box, custom points inside the box move with it
// change a transition's box (entry and/or length). Songs only move when you move them: the next song keeps its place in the mix,
// and transitions that use this song as the outgoing one keep their points at the same mix time. ripple=true moves everything after it.
function boxEdit(k,fn,noMove,ripple){
  if(!(k>0))return fn(S.songs[k]);const B=S.songs[k],o=outOf(k),A=S.songs[o],ids=genIds(k);
  const deps=ripple?[]:insOf(k).filter(m=>m!==k).map(m=>({m,ids:genIds(m),X:start(m),E:start(m)+S.songs[m].tlen}));deps.forEach(q=>clearRows(q.m,q.ids));clearRows(k,ids);
  const so=start(o),X0=start(k),E0=X0+B.tlen,e0=B.entry;fn(B);
  if(B.lock&&B.entry!==e0&&!ripple){B.entry=e0;toast(B.name+' is locked in place. Unlock it with 🔒 in the song list.')}
  const N=S.songs[k+1];if(!ripple&&N&&N.lock&&B.entry-e0>N.entry)B.entry=e0+N.entry;
  B.entry=Math.max(0,B.entry);B.tlen=Math.max(1,B.tlen);const d=noMove?0:B.entry-e0;
  if(d){const inW=ab=>ab>=X0-1e-6&&ab<=E0+1e-6;
    for(const id of TRK.filter(i=>B.tr[i]==='custom')){for(const q of ROW[id].lanes){A.lanes[q].forEach(p=>{if(inW(p[0]+so))p[0]+=d});A.lanes[q].sort((x,y)=>x[0]-y[0])}if(id==='loop')A.loops.forEach(l=>{if(inW(l.at+so))l.at+=d})}}
  genRows(k,ids);B.vcur=-1;
  const de=B.entry-e0;
  if(de&&!ripple){if(N)N.entry=Math.max(0,N.entry-de);
    if(!(noMove&&S.follow))deps.forEach(q=>{const M=S.songs[q.m],inW=ab=>ab>=q.X-1e-6&&ab<=q.E+1e-6;for(const id of TRK.filter(i=>M.tr[i]==='custom')){for(const ln of ROW[id].lanes)B.lanes[ln].forEach(p=>{if(inW(p[0]+X0))p[0]-=de});if(id==='loop')B.loops.forEach(l=>{if(inW(l.at+X0))l.at-=de})}})}
  deps.forEach(q=>genRows(q.m,q.ids));
}
function keepCustom(k){const B=S.songs[k];if(B.lmode==='drops'){B.dropSave=JSON.parse(JSON.stringify(trData(k)));return}if(TRK.some(i=>B.tr[i]==='custom'))B.customSave=JSON.parse(JSON.stringify(trData(k)))}
function setRow(k,id,v){keepCustom(k);S.songs[k].mypre=null;clearTri(k);S.songs[k].lmode=null;clearRows(k,[id]);S.songs[k].tr[id]=v;genRows(k,[id]);S.songs[k].vcur=-1}
function autoTr(k){const a=keyOf(outOf(k)),b=keyOf(k);return a&&b&&!keyOk(a,b)?'echo':'bass'}
function setPreset(k,id){keepCustom(k);S.songs[k].mypre=null;S.songs[k].lmode=null;if(id==='auto')id=autoTr(k);const p=PRESETS.find(x=>x[0]===id);if(!p)return;clearRows(k,TRK);S.songs[k].tr=Object.assign({},p[2]);genRows(k,TRK);S.songs[k].vcur=-1}
function markCustom(q){if(!S.fine)return;const k=curIn();if(k==null)return;const B=S.songs[k];B.mypre=null;clearTri(k);B.lmode=null;const id=q==='loops'?'loop':ROWS.find(R=>R.lanes.includes(q))?.id;if(id&&B.tr[id]!=='custom'){B.tr[id]='custom'}}

// ---------- mix settings ----------
function mixUI(){$('#mixBpm').value=S.mixBpm||'';$('#klock').textContent='Key lock: '+(S.keyLock?'on':'off');$('#klock').classList.toggle('on',S.keyLock);$('#lbal').textContent='Loudness balancing: '+(S.loud?'on':'off');$('#lbal').classList.toggle('on',S.loud);$('#echoT').value=S.echo;$('#bmono').textContent='Bass mono: '+(S.bassMono?'on':'off');$('#bmono').classList.toggle('on',!!S.bassMono)}
$('#klock').onclick=()=>{snap();S.keyLock=!S.keyLock;changed()};
$('#lbal').onclick=()=>{snap();S.loud=!S.loud;changed()};
$('#bmono').onclick=()=>{snap();S.bassMono=!S.bassMono;mixUI();changed();restart();toast(S.bassMono?'Bass mono on: everything under 150 Hz plays in mono, so stacked basslines stay tight.':'Bass mono off.')};
$('#mixBpm').onchange=e=>{const v=+e.target.value;snap();S.mixBpm=v>40&&v<300?v:0;changed()};
$('#echoT').onchange=e=>{S.echo=+e.target.value;changed()};

let rt=0;
function changed(){
  syncOuts();save();dirty=true;
  if(S.view==='trans'){renderTr()}else{renderArr();drawOv()}
  mixUI();
  if(live){clearTimeout(rt);rt=setTimeout(restart,150)}
}

// ---------- export ----------
let dl=null;
const wait=()=>new Promise(r=>setTimeout(r,0));
// exports: songs are balanced to -9 LUFS, so the export master sits 5 dB lower (about -14 LUFS, like streaming services) to leave room for double drops
const EXPORT_GAIN=0.56,APP_VER=67;
// the demo mix is removed from the app; only automated tests (navigator.webdriver) still get its button
if(navigator.webdriver){const d=document.getElementById('demo');if(d)d.hidden=false}
// look-ahead peak limiter for exports: never lets a sample past the ceiling (-1.5 dBFS, about -1 dBTP after MP3), reacts 5 ms early and recovers over ~120 ms.
// Linked stereo, latency compensated, works across chunks.
function makeLimiter(sr,ceil=0.84){const La=Math.round(sr*0.005),rc=Math.exp(-1/(sr*0.12));
  const dl=[new Float32Array(La),new Float32Array(La)],hb=new Float32Array(La+1);let wp=0,sum=La,g=1,n=0,drop=La;
  // sliding minimum of the needed gain over the next La samples (monotonic deque)
  const dqV=new Float32Array(La+2),dqI=new Float64Array(La+2);let qh=0,qt=0;const cap=La+2;
  for(let i=0;i<=La;i++)hb[i]=1;
  function step(l,r,oL,oR,o){const a=Math.max(Math.abs(l),Math.abs(r)),need=a>ceil?ceil/a:1;
    while(qt!==qh&&dqV[(qt-1+cap)%cap]>=need)qt=(qt-1+cap)%cap;dqV[qt]=need;dqI[qt]=n;qt=(qt+1)%cap;
    while(dqI[qh]<=n-La-1)qh=(qh+1)%cap;const h=dqV[qh];
    const bi=n%La;sum+=h-hb[bi];hb[bi]=h;const avg=Math.min(1,sum/La);
    g=Math.min(avg,g*rc+(1-rc));
    const di=n%La,xl=dl[0][di],xr=dl[1][di];dl[0][di]=l;dl[1][di]=r;n++;
    if(drop>0){drop--;return o}oL[o]=xl*g;oR[o]=xr*g;return o+1}
  return{run(L,R){const oL=new Float32Array(L.length),oR=new Float32Array(L.length);let o=0;for(let i=0;i<L.length;i++)o=step(L[i],R[i],oL,oR,o);return[oL.subarray(0,o),oR.subarray(0,o)]},
    flush(){const z=new Float32Array(La);return this.run(z,z)}}}
async function renderRange(from,to,onChunk,prog,opt){opt=opt||{};const LIM=opt.ref?{run:(L,R)=>[L,R],flush:()=>[new Float32Array(0)]}:makeLimiter(44100);const raw=onChunk||(async()=>{});prog=prog||(()=>{});onChunk=async([L,R])=>{const o=LIM.run(L,R);if(o[0].length)await raw(o)};
  // render [from,to) in chunks of 32 bars; 4 bars of warm-up are rendered and dropped so filters and echoes carry over
  // opt.ref: the export check's reference render: low sample rate, longer warm-up and chunk edges that don't line up with the export's
  const sr=opt.sr||44100,PRE=opt.pre||4,CH=opt.ch||32,k2=spb(),first=opt.first||CH;
  for(let a=from;a<to;a+=(a===from?first:CH)){
    const b=Math.min(to,a+(a===from?first:CH)),r0=Math.max(from-PRE,a-PRE),len=Math.ceil((b-r0)*k2*sr);
    const need=S.songs.map((s,k)=>k).filter(k=>overl(k,r0,b));
    // keep every buffer this chunk needs (the cache used to drop earlier ones while later ones were prepared, so songs went missing)
    RKEEP.clear();need.forEach(k=>RKEEP.add(pkey(k)));(S.vox||[]).forEach(v=>{if(voxOver(v,r0,b+1))RKEEP.add(voxKey(v))});
    for(let t=0;t<3;t++){for(const k of need)await prep(k);if(need.every(k=>playable(k)))break}
    const miss=need.filter(k=>!playable(k));if(miss.length){RKEEP.clear();throw new Error('Could not load '+miss.map(k=>S.songs[k].name).join(', ')+'. Try again.')}
    const oc=new OfflineAudioContext(2,len,sr),g=graph(oc,true);
    for(const v of S.vox||[])if(voxOver(v,r0,b+1))await prepV(v);
    need.forEach(k=>schedSong(g,k,r0,b+1,0,1e9));schedFx(g,r0,b+1,0);schedSwell(g,r0,b+1,0);schedVox(g,r0,b+1,0,r0,1e9);
    const out=await oc.startRendering();RKEEP.clear();const skip=Math.round((a-r0)*k2*sr);
    await onChunk([out.getChannelData(0).subarray(skip),out.getChannelData(1).subarray(skip)]);
    prog((b-from)/(to-from));
  }
  const tail=LIM.flush();if(tail[0].length)await raw(tail);
}
// where the mix really goes quiet: each song ends at the earliest of its trim end, its audible end and the point its volume line drops to zero for good
function soundEnd(){let m=0;S.songs.forEach((s,k)=>{const g=segs(k);if(!g.length)return;let e=g[g.length-1].t1;const o=start(k);
  const v=s.lanes.vol;if(v.length&&v[v.length-1][1]<0.01){let i=v.length-1;while(i>0&&v[i-1][1]<0.01)i--;e=Math.min(e,o+v[i][0])}
  if(!s.loops.length)e=Math.min(e,o+audEnd(k)-s.inBar+1);m=Math.max(m,e)});(S.vox||[]).forEach(v=>{m=Math.max(m,v.at+voxBars(v))});return m||mixEnd()}
async function exportMix(full,rng){
  if(!S.songs.length)return toast('Add songs to the mix first.');
  if(!window.lamejs)return toast('The MP3 encoder has not loaded yet. Check your connection and try again.');
  stop();const bar=$('#prog'),msg=$('#exMsg'),pr=v=>bar.style.width=(v*100).toFixed(1)+'%';
  let from=0,to=soundEnd();
  if(rng){from=rng[0];to=rng[1]}else if(!full){const w=trWin();if(!w)return toast('Open a transition first.');from=Math.max(0,w[0]-16);to=w[1]+16}
  to+=2;
  $('#exT').disabled=$('#exF').disabled=true;msg.textContent='Rendering…';pr(0.02);
  try{
    const enc=new lamejs.Mp3Encoder(2,44100,256),parts=[];let secs=0;
    const toI=(a,s,e)=>{const o=new Int16Array(e-s);for(let i=s;i<e;i++){const v=Math.max(-1,Math.min(1,a[i]));o[i-s]=v<0?v*32768:v*32767}return o};
    await renderRange(from,to,async([L,R])=>{const n=L.length;secs+=n/44100;for(let j=0;j<n;j+=1152){const e=Math.min(n,j+1152),m=enc.encodeBuffer(toI(L,j,e),toI(R,j,e));if(m.length)parts.push(new Uint8Array(m));if(j%(1152*200)===0)await wait()}},v=>{pr(v);msg.textContent='Rendering and encoding… '+Math.round(v*100)+'%'});
    const f=enc.flush();if(f.length)parts.push(new Uint8Array(f));
    const blob=new Blob(parts,{type:'audio/mpeg'}),name=fileName($('#exName').value,(S.mixName||'mix')+(full&&!rng?'':' transition')+' '+new Date().toISOString().slice(0,10),'.mp3'),url=URL.createObjectURL(blob);
    const res=$('#exRes');res.innerHTML='';const au=document.createElement('audio');au.controls=true;au.src=url;res.append(au);
    const row=document.createElement('div');row.className='chips';row.style.marginTop='10px';
    const sv=document.createElement('button');sv.className='pri';sv.textContent='Save MP3';
    sv.onclick=async()=>{try{if(!dl)throw{code:'unavailable'};await dl.save({filename:name,data:blob});toast('Saved.')}catch(e){if(e&&e.code==='declined')return;const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove()}};
    const ck=document.createElement('button');ck.textContent='🔍 Check export';ck.title='Renders the same part again a different way and lists bars where the MP3 sounds different';ck.onclick=()=>{ck.disabled=true;exportCheckUI(blob,from,to)};
    row.append(sv,ck);res.append(row);pr(1);
    msg.textContent=`Done: ${(secs/60).toFixed(1)} min, ${(blob.size/1048576).toFixed(1)} MB. Listen here or save it.`;
  }catch(e){RKEEP.clear();msg.textContent='Export failed: '+(e.message||e)}
  $('#exT').disabled=$('#exF').disabled=false;
}
// ---------- export check: decode the MP3, render the same range again a different way, and compare them bar by bar ----------
// The reference uses other chunk edges, a longer warm-up and no limiter, so a fault tied to how the export was cut up
// (a ramp freezing at a chunk edge, a song missing from one chunk) shows up as a difference in level, bass or highs.
function bq(x,type,f,sr){const w=2*Math.PI*f/sr,al=Math.sin(w)/(2*Math.SQRT1_2),c=Math.cos(w);let b0,b1,b2;
  if(type==='lp'){b0=(1-c)/2;b1=1-c;b2=b0}else{b0=(1+c)/2;b1=-(1+c);b2=b0}const a0=1+al,a1=-2*c,a2=1-al;
  const y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;for(let i=0;i<x.length;i++){const v=(b0*x[i]+b1*x1+b2*x2-a1*y1-a2*y2)/a0;x2=x1;x1=x[i];y2=y1;y1=v;y[i]=v}return y}
function barFeats(x,sr,spbSec,n){const lo=bq(x,'lp',150,sr),hi=bq(x,'hp',2500,sr),db=e=>10*Math.log10(e+1e-12),out=[];
  for(let b=0;b<n;b++){const i0=Math.floor(b*spbSec*sr),i1=Math.min(x.length,Math.floor((b+1)*spbSec*sr));if(i1-i0<10){out.push(null);continue}let t=0,l=0,h=0;
    for(let i=i0;i<i1;i++){t+=x[i]*x[i];l+=lo[i]*lo[i];h+=hi[i]*hi[i]}const m=i1-i0;out.push({t:db(t/m),l:db(l/m),h:db(h/m)})}return out}
// best lag (in samples) of b against a, from their short-time energy over the first minute
function bestLag(a,b,sr){const hop=Math.round(sr*0.005),N=Math.min(Math.floor(Math.min(a.length,b.length,sr*60)/hop),12000),ea=new Float32Array(N),eb=new Float32Array(N);
  for(let i=0;i<N;i++){let x=0,y=0;for(let j=i*hop;j<(i+1)*hop;j++){x+=a[j]*a[j];y+=b[j]*b[j]}ea[i]=Math.sqrt(x);eb[i]=Math.sqrt(y)}
  let best=0,bv=-1e9;const M=Math.round(0.3*sr/hop);for(let d=-M;d<=M;d++){let c=0;for(let i=Math.max(0,-d);i<N&&i+d<N;i++)c+=ea[i]*eb[i+d];if(c>bv){bv=c;best=d}}return best*hop}
async function exportCheck(blob,from,to,prog){prog=prog||(()=>{});const sr=11025,k2=spb();
  const ab=await blob.arrayBuffer(),dec=await ctx().decodeAudioData(ab);
  const oc=new OfflineAudioContext(1,Math.ceil(dec.duration*sr),sr),src=oc.createBufferSource();src.buffer=dec;src.connect(oc.destination);src.start();
  const ex=(await oc.startRendering()).getChannelData(0);prog(0.1);
  const parts=[];await renderRange(from,to,async([L,R])=>{const m=new Float32Array(L.length);for(let i=0;i<L.length;i++)m[i]=(L[i]+R[i])/2;parts.push(m)},v=>prog(0.1+0.8*v),{ref:true,sr,pre:16,ch:29,first:13});
  const n0=parts.reduce((a,x)=>a+x.length,0),ref=new Float32Array(n0);{let i=0;for(const x of parts){ref.set(x,i);i+=x.length}}
  for(let i=0;i<ref.length;i++)ref[i]*=0.85; // the export's limiter ceiling, roughly
  const lag=bestLag(ref,ex,sr),exA=lag>0?ex.subarray(lag):ex;
  const nb=Math.floor(Math.min(ref.length,exA.length)/(k2*sr)),A=barFeats(ref,sr,k2,nb),B=barFeats(exA,sr,k2,nb);prog(0.97);
  const bad=[];for(let i=0;i<nb;i++){const a=A[i],b=B[i];if(!a||!b||a.t<-42&&b.t<-42)continue;const why=[];
    const dt=b.t-a.t;if(Math.abs(dt)>4)why.push(dt<0?'quieter':'louder');
    if(a.l>-48||b.l>-48){const dl=(b.l-b.t)-(a.l-a.t);if(Math.abs(dl)>6)why.push(dl<0?'less bass':'more bass')}
    if(a.h>-52||b.h>-52){const dh=(b.h-b.t)-(a.h-a.t);if(Math.abs(dh)>6)why.push(dh<0?'muffled (less highs)':'brighter (more highs)')}
    if(why.length)bad.push({bar:from+i,why})}
  // join neighbouring bars with the same problem into one spot
  const spots=[];for(const x of bad){const l=spots[spots.length-1],k=x.why.join(', ');if(l&&l.key===k&&x.bar-l.b1<=1)l.b1=x.bar;else spots.push({b0:x.bar,b1:x.bar,key:k})}
  return{bars:nb,spots,lag}}
function exportCheckUI(blob,from,to){const host=$('#exRes');let el=$('#exChk');if(!el){el=document.createElement('div');el.id='exChk';el.className='note';el.style.marginTop='10px';host.append(el)}
  el.textContent='Checking the export against the mix… 0%';
  exportCheck(blob,from,to,v=>{el.textContent='Checking the export against the mix… '+Math.round(v*100)+'%'}).then(r=>{
    const tm=b=>fmtT(Math.max(0,(b)*spb()));
    if(!r.spots.length){el.innerHTML='<b>✓ Export check passed.</b> All '+r.bars+' bars match the mix in level, bass and highs.';return}
    el.innerHTML='<b>'+r.spots.length+' spot'+(r.spots.length>1?'s':'')+' sound different in the export:</b>'+r.spots.slice(0,30).map(x=>'<div class="item"><div class="t"><div>Bar '+(+x.b0.toFixed(0))+(x.b1>x.b0?'–'+(+(x.b1+1).toFixed(0)):'')+' ('+tm(x.b0)+'): '+esc(x.key)+'</div></div><button class="sm" data-exgo="'+x.b0+'">Go there</button></div>').join('')+(r.spots.length>30?'<div class="hint">…and '+(r.spots.length-30)+' more.</div>':'')+'<div class="hint" style="margin:6px 0 0">Play these bars in the app and compare them with the MP3. Please tell Claude which ones really differ.</div>'
  }).catch(e=>{el.textContent='The check could not run: '+(e.message||e)})}
$('#exRes').addEventListener('click',e=>{const b=e.target.closest('[data-exgo]');if(!b)return;if(S.view!=='arrange')setView('arrange');seekTo(+b.dataset.exgo);document.getElementById('arr')?.scrollIntoView({behavior:'smooth'});toast('Playhead moved to bar '+b.dataset.exgo+'. Press Play to hear the mix there.')});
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
  $('#plHead').innerHTML=`<b>${esc(SP.cur.name)}</b><span class="hint" style="margin:0">You have ${have} of ${ts.length} songs</span><button class="sm" id="plShow" aria-expanded="${SP.show!==false}">${SP.show!==false?'Hide tracks':'Show tracks'}</button><button class="sm ${SP.missing?'on':''}" id="plMiss">Missing only</button><input type="search" id="plQ" placeholder="Search this playlist" aria-label="Search this playlist" value="${esc(SP.q||'')}">`;
  const qq=norm(SP.q||'');$('#plQ').oninput=e=>{SP.q=e.target.value;plTracksOnly()};
  plTracksOnly();
}
function plTracksOnly(){const ts=SP.tracks,own=ts.map(owned),qq=norm(SP.q||'');
  if(SP.show===false){$('#plTracks').innerHTML='';return}
  $('#plTracks').innerHTML=ts.map((t,k)=>{if(SP.missing&&own[k])return'';if(qq&&!norm(t.name+' '+t.artists.join(' ')).includes(qq))return'';const q=encodeURIComponent(t.artists.join(' ')+' '+t.name),qf=encodeURIComponent(t.artists[0]+' '+t.name+' free download');
    return `<div class="trk ${own[k]?'own':''}"><div><b>${esc(t.name)}</b> <span class="hint">${esc(t.artists.join(', '))}${t.ms?' · '+fmtT(t.ms/1000):''}</span> ${own[k]?'<span class="tag">✓ in your songs</span>':''}</div>${own[k]?'':`<div class="links"><a href="https://www.beatport.com/search?q=${q}" target="_blank" rel="noopener">Beatport</a><a href="https://bandcamp.com/search?q=${q}" target="_blank" rel="noopener">Bandcamp</a><a href="https://soundcloud.com/search?q=${q}" target="_blank" rel="noopener">SoundCloud</a><a href="https://soundcloud.com/search?q=${qf}" target="_blank" rel="noopener">Free download?</a><a href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener" title="Listen on YouTube">▶ YouTube</a></div>`}</div>`}).join('');
}
$('#plsec').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.id==='plMiss'){SP.missing=!SP.missing;plRender()}
  if(b.id==='plShow'){SP.show=SP.show===false;plRender()}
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
  $('#plList').innerHTML=mine.length?`<select id="plSel" style="width:100%;max-width:420px" aria-label="Your playlists"><option value="">Choose one of your playlists (${mine.length})…</option>${mine.map(p=>`<option value="${esc(p.id)}" ${SP.cur&&SP.cur.id===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`:(SP.me?'<p class="hint">No playlists of your own found.</p>':'');
  const sel=$('#plSel');if(sel)sel.onchange=()=>{if(sel.value)spOpen(sel.value)};
}
(async()=>{spRender();if(canSp()){await spCallback();if(SP.tok)spLoad()}const last=await new Promise(r=>setTimeout(async()=>r(await dbGet('kv','pl:last')),300));if(last&&!SP.cur){SP.cur=last.meta;SP.tracks=last.tracks;plRender()}})();


// demo loops: synthesized drum & bass, no copyrighted audio
let demoBusy=null;
async function demo(quiet){if(S.kind==='lab'&&!quiet)return toast('Go back to your mix first (← Back to my mix).');
  if(demoBusy)return demoBusy;
  return demoBusy=(async()=>{
  stop();if(!quiet)toast('Loading the demo mix…');
  // fast path: ready-made demo files and their analysis; falls back to building them in the browser
  try{const c=ctx();if(!quiet)c.resume();const meta=await (await fetch('demo/demo.json')).json();const ids=Object.keys(meta);
    const bufs=await Promise.all(ids.map(async id=>{const ab=await (await fetch('demo/'+id+'.mp3')).arrayBuffer();return await new Promise((res,rej)=>c.decodeAudioData(ab,res,rej))}));
    ids.forEach((id,i)=>{DEC.set(id,bufs[i]);LIB.set(id,Object.assign({},meta[id],{pf:Float32Array.from(meta[id].pf),pl:Float32Array.from(meta[id].pl)}))});
    return finishDemo(quiet,ids)}catch(e){}
  if(!quiet)toast('Building the demo mix…');
  const mk=async(bpm,bars,root,seed)=>{
    const sr=44100,bt=60/bpm,len=bars*4*bt+1,oc=new OfflineAudioContext(2,Math.ceil(len*sr),sr);
    const out=oc.createGain();out.gain.value=0.7;out.connect(oc.destination);
    const nb=oc.createBuffer(1,sr,sr);const nd=nb.getChannelData(0);for(let i=0;i<sr;i++)nd[i]=Math.random()*2-1;
    const kick=t=>{const o=oc.createOscillator(),g=oc.createGain();o.frequency.setValueAtTime(160,t);o.frequency.exponentialRampToValueAtTime(42,t+0.12);g.gain.setValueAtTime(1,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.35);o.connect(g);g.connect(out);o.start(t);o.stop(t+0.4)};
    const noise=(t,d,f,v,type)=>{const s=oc.createBufferSource(),h=oc.createBiquadFilter(),g=oc.createGain();s.buffer=nb;h.type=type||'highpass';h.frequency.value=f;g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(0.001,t+d);s.connect(h);h.connect(g);g.connect(out);s.start(t,Math.random()*0.5);s.stop(t+d+0.02)};
    const snare=t=>{noise(t,0.22,1200,0.7,'bandpass');const o=oc.createOscillator(),g=oc.createGain();o.frequency.value=190;g.gain.setValueAtTime(0.5,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.12);o.connect(g);g.connect(out);o.start(t);o.stop(t+0.15)};
    const bass=oc.createGain();bass.gain.value=0;const bl=oc.createBiquadFilter();bl.type='lowpass';bl.frequency.value=380;bl.Q.value=6;bl.connect(bass);bass.connect(out);
    const o1=oc.createOscillator(),o2=oc.createOscillator();o1.type=o2.type='sawtooth';o2.detune.value=14;o1.connect(bl);o2.connect(bl);o1.start(0);o2.start(0);
    const notes=[[0,5,3,-4],[0,0,3,-2],[0,3,-2,5]][seed];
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
  const defs=[['demoA',174,43.65,0,'Demo loop A (174)'],['demoB',172,49,1,'Demo loop B (172)'],['demoC',175,41.2,2,'Demo loop C (175)']];
  const bufs=await Promise.all(defs.map(x=>mk(x[1],64,x[2],x[3])));
  for(let i=0;i<defs.length;i++){
    const[id,,,,name]=defs[i],buf=bufs[i],r=await analyzeBuf(buf);DEC.set(id,buf);
    LIB.set(id,{id,name,demo:true,status:'ready',dur:buf.duration,bpm:r.bpm,offset:r.offset,key:r.key,lufs:r.lufs,peak:r.peak,pf:r.peaks.f,pl:r.peaks.l});
  }
  return finishDemo(quiet,defs.map(x=>x[0]));
  if(!quiet){
    snap();S.songs=[];defs.forEach(x=>addToMix(x[0],true));
    S.play=0;S.sel=[0,1];S.view='arrange';fixSel();setView('arrange');renderAll();changed();toast('Demo mix ready: 3 synthesized songs. Tap a transition to edit it.');
  }else{renderLib();renderAll()}
  })().finally(()=>{demoBusy=null});
}
function finishDemo(quiet,ids){
  if(!quiet){snap();S.songs=[];ids.forEach(id=>addToMix(id,true));S.play=0;S.sel=[];fixSel();setView('arrange');renderAll();changed();toast('Demo mix ready: 3 synthesized songs. Tap a transition to edit it.')}
  else{renderLib();renderAll()}}
$('#demo').onclick=()=>demo();

// ---------- misc ----------
let tt=0;function toast(m){const s=$('#sel');if(s)s.textContent=m;if(S.view!=='trans'){const e=$('#exMsg');if(e)e.textContent=m}clearTimeout(tt);tt=setTimeout(()=>showSel(),4000)}
document.addEventListener('keydown',e=>{
  if(e.target.matches('input,select,textarea'))return;
  if(e.code==='Space'){e.preventDefault();play()}
  else if(e.key==='l'||e.key==='L'){if(!e.metaKey&&!e.ctrlKey)$('#loopBtn').click()}
  else if((e.key==='f'||e.key==='F')&&!e.metaKey&&!e.ctrlKey&&S.view==='trans'){$('#fineTog').click()}
  else if((e.metaKey||e.ctrlKey)&&(e.key==='z'||e.key==='Z')){e.preventDefault();(e.shiftKey?$('#redo'):$('#undo')).click()}
  else if((e.key==='Delete'||e.key==='Backspace')&&selPt&&S.view==='trans'){e.preventDefault();$('#delpt').click()}
});
{const av=document.getElementById('appVer');if(av)av.textContent='App version '+APP_VER+' · export level about -14 LUFS, peaks held at -1.5 dB';}
window.__mix={S:()=>S,exportCheck,loopsHere,curLoop:()=>curLoop(),LSI:()=>LSI,cleanName,keyRel,dbPut,mainDrops,mainDropsOld,soundEnd,mixEnd,xy:(r,t,v)=>[xOf(t),yOf(r,v)],liveN:()=>LIVEG.size,isLive:()=>!!live,autoMix,bestOrder,dropRuns,LIB,DEC,analyzeBuf,segs,starts,start,playable,prep,exportMix,renderRange,demo,addFiles,setPreset,setRow,boxEdit,openTrans,setView,splitAt,trimStart,secOf,dropAt,trWin,vround:(q,v)=>vround(q,v),isolator,moveGroup,nameSim,liveTap:()=>live?{ctx:actx,node:live.g.master}:null,liveChains:()=>live?[...live.g.chains.entries()].map(([u,N])=>[S.songs.findIndex(s=>s.uid===u),!!N.off]):null,spb,livePos,mixName:()=>S.mixName,fileName,msel:a=>{if(a)MSEL=a;return MSEL},ovRange,labNew,labOpen,labBack,sendToLab,labAddTo,labChain,labRange,addToMix,mixes:()=>MIXES,labSel:()=>LABSEL};
$('#keyRep').onclick=()=>keyReport();
// song list as text: name + key, grouped by category or one A to Z list
let LISTM='grp';
function songListText(m){const rs=[...LIB.values()].filter(r=>!r.demo).sort((a,b)=>a.name.localeCompare(b.name)),ln=r=>r.name+' — '+(r.status==='ready'&&r.key?r.key.camelot+(keyQ(r)?'?':''):'key not read yet');
  if(m==='all')return 'All songs ('+rs.length+')\n'+rs.map(ln).join('\n');
  return CATS.map(([c,l])=>{const g=rs.filter(r=>catOf(r)===c);return g.length?l+' ('+g.length+')\n'+g.map(ln).join('\n'):''}).filter(Boolean).join('\n\n')}
function listUI(){const el=$('#listBox'),t=songListText(LISTM);
  el.innerHTML=`<div class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><b style="flex:1 1 auto">Song list</b><button class="sm ${LISTM==='grp'?'pri':''}" data-lm="grp">By category</button><button class="sm ${LISTM==='all'?'pri':''}" data-lm="all">All A–Z</button></div><textarea readonly style="width:100%;min-height:180px;margin:6px 0;font:12px/1.4 ui-monospace,monospace" aria-label="Song list">${esc(t)}</textarea><div class="row" style="gap:6px"><button class="sm pri" data-lm="copy">Copy</button><button class="sm" data-lm="save">Save .txt</button><button class="sm" data-lm="close">Close</button></div>`}
$('#songList').onclick=()=>{const el=$('#listBox');el.hidden=!el.hidden;if(!el.hidden){listUI();el.scrollIntoView({block:'nearest',behavior:'smooth'})}};
$('#listBox').onclick=async e=>{const b=e.target.closest('[data-lm]');if(!b)return;const a=b.dataset.lm,t=songListText(LISTM);
  if(a==='grp'||a==='all'){LISTM=a;listUI()}else if(a==='close')$('#listBox').hidden=true;
  else if(a==='copy'){try{await navigator.clipboard.writeText(t);toast('Copied the song list.')}catch(_){const ta=$('#listBox textarea');ta.focus();ta.select();toast('Select all and copy the text above.')}}
  else if(a==='save')saveBlob(new Blob([t],{type:'text/plain'}),'mixlab-songs-'+new Date().toISOString().slice(0,10)+'.txt')};
{const tg=(btn,sec,cls)=>{const b=$(btn);b.onclick=()=>{const on=$(sec).classList.toggle(cls);b.setAttribute('aria-expanded',on);b.classList.toggle('on',on)}};tg('#libFilt','#libsec','showf');tg('#libMore','#libsec','showm');tg('#exMore','#out','showm')}
{const fl=()=>{const on=!!($('#lbMin').value||$('#lbMax').value||$('#lKey').value||($('#lTag')&&$('#lTag').value));$('#libFilt').textContent=on?'Filters ●':'Filters';if(on)$('#libsec').classList.add('showf')};document.querySelector('#libsec .libf').addEventListener('input',fl);document.querySelector('#libsec .libf').addEventListener('change',fl)}
$('#catTabs').onclick=e=>{const b=e.target.closest('[data-catf]');if(!b)return;CATF=b.dataset.catf;try{localStorage.setItem('mixlab_cat',CATF)}catch(_){}renderLib()};
$('#cleanAll').onclick=()=>cleanOpen([...LIB.values()].filter(r=>!r.demo).map(r=>r.id));
$('#cleanBox').addEventListener('change',e=>{const t=e.target;if(t.dataset.cli!=null){CLEAN.rows[+t.dataset.cli][3]=t.checked;cleanUI()}if(t.dataset.clauto!=null){localStorage.setItem('mixlab_autoclean',t.checked?'1':'0');toast(t.checked?'New songs get clean names when you add them.':'New songs keep their file names.')}});
$('#cleanBox').addEventListener('input',e=>{const t=e.target;if(t.dataset.cln!=null){const r=CLEAN.rows[+t.dataset.cln];r[2]=t.value;if(!r[3]){r[3]=true;const c=$('#cleanBox [data-cli="'+t.dataset.cln+'"]');if(c)c.checked=true}const on=CLEAN.rows.filter(r=>r[3]).length,g=$('#cleanBox [data-cl="go"]');if(g){g.disabled=!on;g.textContent='Clean '+on+' name'+(on===1?'':'s')}}});
$('#cleanBox').addEventListener('keydown',e=>{if(e.target.dataset.cln!=null){e.stopPropagation();if(e.key==='Enter')$('#cleanBox [data-cl="go"]')?.click()}});
$('#cleanBox').addEventListener('click',async e=>{const b=e.target.closest('[data-cl]');if(!b)return;const a=b.dataset.cl;
  if(a==='close'){CLEAN=null;cleanUI();return}
  if(a==='go'){const map={},undo=[];for(const[id,old,nw,on]of CLEAN.rows){const n=String(nw).replace(/\s+/g,' ').trim();if(on&&n&&n!==old&&LIB.has(id)){map[id]=n;undo.push([id,old])}}
    if(!undo.length){CLEAN=null;cleanUI();return}await renameSongs(map);CLEAN={undo};cleanUI();toast('Cleaned '+undo.length+' name'+(undo.length>1?'s':'')+', also in your saved mixes and labs.');return}
  if(a==='undo'){const map={};for(const[id,old]of CLEAN.undo)map[id]=old;await renameSongs(map);CLEAN=null;cleanUI();toast('Names put back.')}});

$('#labNew').onclick=labNew;$('#labBack').onclick=labBack;$('#labChain').onclick=labChain;
$('#labNotes').onchange=e=>{const L=S.lab||(S.lab={});L.notes=e.target.value;save()};
$('#toLab').onclick=async()=>{const ix=selIdx();if(ix.length<2)return;const d=await sendToLab(ix);toast('Saved to the Lab as “'+d.mixName+'”. Find it in Arrange under Transition Lab.')};
// scrollbars under Arrange and Transitions: drag the thumb (or tap the track) to move left and right when zoomed in
function hsb(el,get,set){const th=el.firstElementChild;let dr=null;
  const upd=()=>{const[lo,hi,a,b]=get(),tw=hi-lo||1,l=Math.max(0,(a-lo)/tw),w=Math.min(1,(b-a)/tw);th.style.left=(l*100)+'%';th.style.width=(w*100)+'%';el.classList.toggle('full',w>=0.999)};
  el.addEventListener('pointerdown',e=>{el.setPointerCapture(e.pointerId);const r=el.getBoundingClientRect(),[lo,hi,a,b]=get(),tw=hi-lo,px=(e.clientX-r.left)/r.width*tw+lo;
    if(e.target!==th){const w=b-a;set(px-w/2,px+w/2)}const[,,a2]=get();dr={x0:e.clientX,a0:a2,tw,rw:r.width}});
  el.addEventListener('pointermove',e=>{if(!dr)return;const[,,a,b]=get(),w=b-a,na=dr.a0+(e.clientX-dr.x0)/dr.rw*dr.tw;set(na,na+w)});
  const end=()=>{dr=null};el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end);return upd}
var ovSbU=hsb($('#ovSb'),()=>{const[a,b]=ovRange(),end=Math.max(16,mixEnd()+2);return[Math.min(-1,a),Math.max(end,b),a,b]},(a,b)=>{const end=Math.max(16,mixEnd()+2),w=b-a;a=Math.max(-1,Math.min(end-w,a));S.ova=a;S.ovb=a+w;drawOv()});
const trLim=()=>{if(!S.fine&&S.sz){const w=trWin();if(w)return baseWin(w)}const w=trWin(),bw=w?baseWin(w):[0,0];return[Math.min(-4,bw[0]),Math.max(mixEnd()+4,bw[1])]};
var trSbU=hsb($('#trSb'),()=>{const[lo,hi]=trLim();return[Math.min(lo,S.va),Math.max(hi,S.vb),S.va,S.vb]},(a,b)=>{const[lo,hi]=trLim(),w=b-a;a=Math.max(lo,Math.min(hi-w,a));S.va=a;S.vb=a+w;if(!S.fine&&S.sz)clampSz();dirty=true;draw()});
// snap size for moving and sliding songs: auto (by zoom), a fixed step, or off (free). Shift always gives a beat in auto.
const snapQ=(e,auto)=>{const v=S.snap??'auto';if(v==='auto')return e.shiftKey?0.25:auto;return +v};
document.querySelectorAll('.snapSel').forEach(sel=>{sel.value=String(S.snap??'auto');sel.onchange=()=>{S.snap=sel.value==='auto'?'auto':+sel.value;document.querySelectorAll('.snapSel').forEach(o=>o.value=sel.value);save();toast(S.snap==='auto'?'Snap follows the zoom.':S.snap?'Songs now move in steps of '+S.snap+' bar.':'Snap off: songs move freely.')}});
// hide/show whole sections and the song list (remembered on this device)
{const FK='mixlab_fold';let F={};try{F=JSON.parse(localStorage.getItem(FK)||'{}')}catch(e){}
 const setF=(id,on)=>{F[id]=on;try{localStorage.setItem(FK,JSON.stringify(F))}catch(e){}};
 // sections you rarely need start folded until you open them once
 const DEF={mixset:true,plsec:true,vidsec:true,bksec:true};
 const mk=(id,el,apply)=>{const b=document.createElement('button');b.className='xs fold';const upd=()=>{const on=id in F?!!F[id]:!!DEF[id];apply(on);b.textContent=on?'Show':'Hide';b.setAttribute('aria-expanded',!on)};b.onclick=()=>{setF(id,!(id in F?!!F[id]:!!DEF[id]));upd()};el.append(b);upd()};
 document.querySelectorAll('section>h2').forEach(h=>{const sec=h.parentElement;if(!sec.id||sec.id==='arr'||sec.id==='tr')return;mk(sec.id,h,on=>sec.classList.toggle('folded',on))});
 const lh=document.getElementById('mlHead');if(lh)mk('mixlist',lh,on=>{$('#mixlist').hidden=on});
 window.SUGF=()=>!!F.sug;document.addEventListener('click',e=>{const b=e.target.closest('[data-sugf]');if(!b)return;setF('sug',!F.sug);renderLib()})}
$('#mselBtn').onclick=()=>{MSELON=!MSELON;if(MSELON){if(S.asel&&!MSEL.includes(S.asel))MSEL.push(S.asel);S.asel=null}else MSEL=[];mselUI();drawOv();if(MSELON)toast('Tap songs to select them, then drag one to move them all together. Ctrl- or Shift-click works too.')};
$('#mselAfter').onclick=selectAfter;
// move the selected songs to the top or bottom of the list (their transitions are set up again for the new order)
function moveSel(top){const sel=S.songs.filter(s=>MSEL.includes(s.uid));if(!sel.length)return;snap();reorder(()=>{const rest=S.songs.filter(s=>!MSEL.includes(s.uid));S.songs=top?sel.concat(rest):rest.concat(sel)});fixSel();renderAll();changed();toast('Moved '+sel.length+' song'+(sel.length>1?'s':'')+' to the '+(top?'top':'bottom')+'.')}
$('#mlTop').onclick=()=>moveSel(true);$('#mlBot').onclick=()=>moveSel(false);$('#mselCopy').onclick=copyGroup;$('#mselPaste').onclick=pasteGroup;
$('#mselClr').onclick=()=>{MSEL=[];MSELON=false;mselUI();drawOv()};
setView(S.view);mixUI();loopUI();resize();loadLib();
}
