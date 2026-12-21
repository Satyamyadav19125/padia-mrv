/* =======================================================================
   MEASUREMENT + VERIFICATION
   The Atlas keeps its reporting side exactly as it was. These two stages add
   the field-visit stream (one record per pipe reading, with its photo and the
   place it was taken) and the checks that run over it.

   Data comes from /api/visits when the field form is connected (see
   api/visits.js and the Settings page). With no form connected the tool reads
   the readings baked into this page - the individual pipe readings the Atlas
   already carries, one row each.
   ======================================================================= */

const STAGES=[
  {k:'measure',label:'Field visits',sub:'Measurement',icon:'📍',tabs:['visits','pipes']},
  {k:'verify', label:'Verification',sub:'Checks',     icon:'🚩',tabs:['flags','geocheck']},
  {k:'report', label:'Report',      sub:'Kharif 2025',icon:'📊',tabs:['overview','water','meter','methane','farminfo']},
];
const STAGE_OF={};STAGES.forEach(s=>s.tabs.forEach(t=>STAGE_OF[t]=s.k));
MODULES.visits  ={label:'Reading stream',icon:'📍',color:'#3FB6D6',kind:'cats',mrv:1};
MODULES.pipes   ={label:'Farms & pipes', icon:'🧭',color:'#4FC0A0',kind:'cats',mrv:1};
MODULES.flags   ={label:'Red flags',     icon:'🚩',color:'#E0765C',kind:'cats',mrv:1};
MODULES.geocheck={label:'Location check',icon:'🛰️',color:'#A78BF0',kind:'cats',mrv:1};

const MRV={
  visits:[], byFarm:{}, byId:{},
  loaded:false, live:false, err:'', note:'', season:'', fetchedAt:null,
  photoKind:'visit', gpsKind:'visit', pipeKind:'', partial:false,
  flags:[], byVisit:{}, ruleCount:{},
  sel:null, win:'w1', rule:'', limit:60, checked:{},
  tmax:0, tmin:0,
};
const isMRV=()=>!!(MODULES[state.module]&&MODULES[state.module].mrv);
try{MRV.checked=JSON.parse(localStorage.getItem('fa-checked')||'{}')}catch(e){MRV.checked={}}
const saveChecked=()=>{try{localStorage.setItem('fa-checked',JSON.stringify(MRV.checked))}catch(e){}};

/* ---------- geometry: is the reading where the farm is? ---------- */
const polyByKey={};
GEO.features.forEach(ft=>{if(ft.geometry)(polyByKey[ft.properties.key]=polyByKey[ft.properties.key]||[]).push(ft.geometry)});
function ringHas(lon,lat,ring){let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){const xi=ring[i][0],yi=ring[i][1],xj=ring[j][0],yj=ring[j][1];
    if(((yi>lat)!==(yj>lat))&&(lon<(xj-xi)*(lat-yi)/((yj-yi)||1e-12)+xi))inside=!inside}
  return inside}
function polyHas(lon,lat,poly){if(!ringHas(lon,lat,poly[0]))return false;
  for(let i=1;i<poly.length;i++)if(ringHas(lon,lat,poly[i]))return false;return true}
function geomHas(lon,lat,g){if(!g)return false;
  if(g.type==='Polygon')return polyHas(lon,lat,g.coordinates);
  if(g.type==='MultiPolygon')return g.coordinates.some(p=>polyHas(lon,lat,p));return false}
function inFarm(lon,lat,key){const gs=polyByKey[key];if(!gs||lon==null)return null;return gs.some(g=>geomHas(lon,lat,g))}
const MPD=111320;                                    // metres per degree of latitude
function metres(a,b){const k=Math.cos((a[1]+b[1])/2*Math.PI/180);
  return Math.hypot((a[0]-b[0])*k,(a[1]-b[1]))*MPD}
function segDist(p,a,b){const k=Math.cos(p[1]*Math.PI/180);
  const ax=a[0]*k,ay=a[1],bx=b[0]*k,by=b[1],px=p[0]*k,py=p[1];
  const dx=bx-ax,dy=by-ay,L=dx*dx+dy*dy;
  let t=L?((px-ax)*dx+(py-ay)*dy)/L:0;t=Math.max(0,Math.min(1,t));
  return Math.hypot(px-(ax+t*dx),py-(ay+t*dy))*MPD}
function distToFarm(lon,lat,key){const gs=polyByKey[key];
  if(gs&&gs.length){let best=Infinity;
    gs.forEach(g=>{const polys=g.type==='MultiPolygon'?g.coordinates:[g.coordinates];
      polys.forEach(poly=>poly.forEach(ring=>{for(let i=1;i<ring.length;i++){const d=segDist([lon,lat],ring[i-1],ring[i]);if(d<best)best=d}}))});
    if(isFinite(best))return Math.round(best)}
  const f=byKey[key];
  if(f&&f.centroid)return Math.round(metres([lon,lat],f.centroid));
  return null}

/* ---------- loading ---------- */
const COLD=(s)=>{const t=Date.parse(String(s).length<=10?s+'T06:00:00':s);return isNaN(t)?null:t};
function normRows(d){
  const ci={};(d.cols||[]).forEach((c,i)=>ci[c]=i);
  const g=(r,c)=>{const i=ci[c];return i==null?null:r[i]};
  return (d.rows||[]).map((r,n)=>{
    const date=g(r,'date');const t=COLD(date);
    return {id:g(r,'id')!=null?String(g(r,'id')):'v'+n, t, date:String(date||'').slice(0,10),
      time:(String(date||'').length>10?String(date).slice(11,16):''),
      farm:g(r,'farm')!=null?String(g(r,'farm')):null, pipe:g(r,'pipe')||'', cm:g(r,'cm'),
      lon:g(r,'lon'), lat:g(r,'lat'), m3:g(r,'m3'), meter:g(r,'meter'), photo:g(r,'photo')||'',
      surveyor:g(r,'surveyor')||'', note:g(r,'note')||'', sub:g(r,'sub')||null,
      farmLabel:g(r,'farmLabel')||'', villageLabel:g(r,'villageLabel')||''};
  }).filter(v=>v.t!=null);
}
// a live submission may name the farm any number of ways — try each in turn
const normName=s=>String(s||'').toLowerCase().replace(/[^a-z]/g,'');
const nameIdx={};FARMS.forEach(f=>{if(f.farmer){const n=normName(f.farmer);(nameIdx[n]=nameIdx[n]||[]).push(f)}});
// a bounding box per farm, so the last-resort sweep tests only plausible fields
const bboxByKey={};
(function(){for(const key in polyByKey){let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
  polyByKey[key].forEach(g=>{const polys=g.type==='MultiPolygon'?g.coordinates:[g.coordinates];
    polys.forEach(poly=>poly.forEach(ring=>ring.forEach(p=>{
      if(p[0]<x0)x0=p[0];if(p[0]>x1)x1=p[0];if(p[1]<y0)y0=p[1];if(p[1]>y1)y1=p[1]})))});
  if(x0<1e9)bboxByKey[key]=[x0,y0,x1,y1]}})();
// plot codes written into a label, whole tokens only, suffixed codes included
function plotCodes(str){
  const out=[],re=/(?:^|[^0-9A-Za-z])(\d{3,6}(?:[_-]?[A-Za-z])?)(?=[^0-9A-Za-z]|$)/g;let m;
  while((m=re.exec(str))!==null){const tok=m[1],stem=tok.replace(/[_-]?[A-Za-z]$/,'');
    if(byKey[tok])out.push(tok);else if(byKey[stem])out.push(stem)}
  return out}
function matchFarm(v){
  if(v.farm&&byKey[v.farm])return v.farm;
  const codes=plotCodes((v.farmLabel||'')+' '+(v.farm||''));
  if(codes.length){
    // a season or a date in the label is not the plot code when a real one follows
    const real=codes.filter(c=>!/^(19|20)\d\d$/.test(c));
    const pick=real.length?real:codes;
    return pick[pick.length-1]}
  const cand=nameIdx[normName(v.farmLabel)];
  if(cand&&cand.length===1)return cand[0].key;
  if(cand&&cand.length>1&&v.villageLabel){
    const vv=normName(v.villageLabel);const hit=cand.find(f=>normName(f.village)===vv);
    if(hit)return hit.key}
  if(v.lon!=null&&v.lat!=null){
    for(const key in polyByKey){if(!byKey[key])continue;
      const b=bboxByKey[key];
      if(b&&(v.lon<b[0]||v.lon>b[2]||v.lat<b[1]||v.lat>b[3]))continue;
      if(polyByKey[key].some(g=>geomHas(v.lon,v.lat,g)))return key}}
  return null;
}
// drop the rows AND everything derived from them, so nothing stale survives a reload
function mrvClear(){MRV.visits=[];MRV.byFarm={};MRV.byId={};MRV.tmax=0;MRV.tmin=0;MRV.sel=null;computeFlags()}
async function loadVisits(force){
  let data=null,live=false,err='',partial=false;
  try{const r=await fetch('api/visits'+(force?'?refresh=1':''),{cache:force?'no-store':'default'});
    if(r.ok){const j=await r.json();
      if(j&&j.configured===false)err=j.reason||'';
      else if(j&&Array.isArray(j.rows)&&j.rows.length){data=j;live=true;partial=!!j.partial}
      else if(j&&Array.isArray(j.rows))live=true;          // connected, nothing submitted yet
      else if(j&&j.error)err=j.error}
  }catch(e){}
  if(!data&&!live){const el=document.getElementById('visits');       // the readings baked into this page
    if(el){try{data=JSON.parse(el.textContent)}catch(e){}}}
  MRV.loaded=true;MRV.err=err;MRV.fetchedAt=Date.now();MRV.partial=partial;MRV.live=live;
  if(!data){mrvClear();if(isMRV())render();return}
  MRV.note=data.note||'';MRV.season=data.season||'';MRV.photoKind=data.photoKind||'visit';MRV.gpsKind=data.gpsKind||'visit';MRV.pipeKind=data.pipeKind||'';
  const rows=normRows(data);
  rows.forEach(v=>{v.farm=matchFarm(v)});
  rows.sort((a,b)=>a.t-b.t||String(a.id).localeCompare(String(b.id)));
  MRV.visits=rows;MRV.byFarm={};MRV.byId={};
  rows.forEach(v=>{MRV.byId[v.id]=v;if(v.farm)(MRV.byFarm[v.farm]=MRV.byFarm[v.farm]||[]).push(v)});
  MRV.tmax=rows.length?rows[rows.length-1].t:0;
  MRV.tmin=rows.length?rows[0].t:0;
  computeFlags();pickWin();
  if(isMRV())render();
}

/* ---------- the checks ---------- */
const RULES={
  range:   {sev:'high',label:'Water level out of range',  why:'A reading below 0 cm, or above the 30 cm length of the pipe, is not a measurement the pipe can give.'},
  nogps:   {sev:'high',label:'No location recorded',      why:'The visit carries no GPS point, so it cannot be tied to a field.'},
  outside: {sev:'high',label:'Taken away from the field', why:'The GPS point of the visit falls outside the farm boundary on file.'},
  nofarm:  {sev:'high',label:'Farm not identified',       why:'The visit cannot be matched to a farm in the Atlas.'},
  meterdown:{sev:'high',label:'Meter reading went down',  why:'A water meter only counts upward, so a lower number means a misread or the wrong meter.'},
  jump:    {sev:'med', label:'Sudden change in level',    why:'The level in this pipe moved more than 10 cm from its reading before, inside two days.'},
  frozen:  {sev:'med', label:'Same reading repeated',     why:'Four or more readings of the same pipe in a row carry exactly the same standing-water level. A pipe that stays dry repeats 0 cm legitimately and is left out.'},
  dup:     {sev:'med', label:'Two readings, same pipe & day',why:'The same pipe was recorded twice on one day.'},
  nophoto: {sev:'low', label:'No pipe photo',             why:'The visit has no photo, so the reading cannot be checked against the pipe.'},
  gap:     {sev:'low', label:'Long gap before this visit',why:'More than a fortnight passed since the farm was last visited.'},
};
const GPS_SLOP=30;   // a GPS fix and a hand-drawn boundary never agree to the metre
function ruleText(k){const R=RULES[k];const live=MRV.gpsKind==='visit';
  if(k==='outside'&&!live)return{label:'Pipe sits outside the field',why:'The pipe location on file falls outside the boundary mapped for that farm.'};
  if(k==='nogps'&&!live)return{label:'No pipe location on file',why:'A reading with no point cannot be tested against the field boundary.'};
  return R}
const RULE_ORDER=['range','nogps','outside','nofarm','meterdown','jump','frozen','dup','nophoto','gap'];
// a check only reports a count when the records it needs are actually present
function ruleRuns(k){
  if(k==='nophoto')return MRV.photoKind==='visit';
  if(k==='dup')return MRV.pipeKind!=='inferred';
  if(k==='meterdown')return MRV.visits.some(v=>v.meter!=null);
  return true}
function computeFlags(){
  const out=[];MRV.byVisit={};MRV.ruleCount={};
  const add=(v,rule,msg)=>{const f={id:v.id,rule,sev:RULES[rule].sev,msg,t:v.t};out.push(f);
    (MRV.byVisit[v.id]=MRV.byVisit[v.id]||[]).push(f);MRV.ruleCount[rule]=(MRV.ruleCount[rule]||0)+1};
  MRV.visits.forEach(v=>{
    if(v.cm!=null&&(v.cm<0||v.cm>30))add(v,'range',fmt(v.cm,1)+' cm recorded in the pipe.');
    if(!v.farm)add(v,'nofarm','“'+(v.farmLabel||v.farm||'unnamed')+'” is not a farm the Atlas knows.');
    if(v.lon==null||v.lat==null){add(v,'nogps',MRV.gpsKind==='visit'?'The surveyor saved no GPS point for this visit.':'That farm has no pipe point in the project map.')}
    else if(v.farm){
      const ins=inFarm(v.lon,v.lat,v.farm);
      if(ins===false){const d=distToFarm(v.lon,v.lat,v.farm);
        if(d==null||d>GPS_SLOP){v.offBy=d;add(v,'outside',d!=null?('The point sits '+fmt(d)+' m outside the boundary.'):'The point sits outside the boundary.')}
        else {v.inside=true;v.nearEdge=d}}      // just outside, inside the GPS tolerance
      else if(ins===true)v.inside=true;
    }
    if(MRV.photoKind==='visit'&&!v.photo)add(v,'nophoto','Nothing to look at for this reading.');
  });
  const pipeKnown=MRV.pipeKind!=='inferred';      // a reconstructed pipe id cannot prove a duplicate
  Object.keys(MRV.byFarm).forEach(key=>{
    const list=MRV.byFarm[key];
    // the farm's own sequence: how often it is visited, and its single water meter
    let lastMeter=null;
    for(let i=0;i<list.length;i++){const v=list[i],p=i?list[i-1]:null;
      if(p){
        const days=(v.t-p.t)/DAY;
        if(days>14)add(v,'gap','The farm was last visited '+fmt(Math.round(days))+' days earlier.');
        // compare against the last meter actually recorded, not the previous visit,
        // so a skipped meter box cannot hide a reversal
        if(v.meter!=null&&lastMeter!=null&&v.meter<lastMeter)
          add(v,'meterdown',fmt(lastMeter,1)+' → '+fmt(v.meter,1)+' on the meter.');
      }
      if(v.meter!=null)lastMeter=v.meter;
    }
    // a water level belongs to one pipe, so the level checks follow each pipe's own
    // run: two pipes read on the same farm on the same day are not a sudden change
    const byPipe={};list.forEach(v=>{(byPipe[v.pipe||'']=byPipe[v.pipe||'']||[]).push(v)});
    Object.keys(byPipe).forEach(pid=>{
      const seq=byPipe[pid];let run=1;
      for(let i=0;i<seq.length;i++){const v=seq[i],p=i?seq[i-1]:null;
        if(p){
          const days=(v.t-p.t)/DAY,dd=Math.max(1,Math.round(days));
          if(v.cm!=null&&p.cm!=null&&days>0&&days<=2&&Math.abs(v.cm-p.cm)>10)
            add(v,'jump',fmt(p.cm,1)+' cm → '+fmt(v.cm,1)+' cm in '+fmt(dd)+' day'+(dd===1?'':'s')+'.');
          if(pipeKnown&&v.pipe&&p.pipe&&v.date===p.date)
            add(v,'dup','Pipe '+v.pipe+' already has a reading on '+dLabel(v.date)+'.');
          run=(v.cm!=null&&p.cm!=null&&v.cm===p.cm)?run+1:1;
        }
        if(run>=4&&v.cm>0&&(i===seq.length-1||seq[i+1].cm!==v.cm))
          add(v,'frozen',fmt(v.cm,1)+' cm recorded on '+fmt(run)+' readings in a row.');
      }
    });
  });
  out.sort((a,b)=>b.t-a.t);
  MRV.flags=out;
}

/* ---------- small helpers ---------- */
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function dLabel(d){const t=COLD(d);if(t==null)return d||'—';const x=new Date(t);return x.getDate()+' '+MON[x.getMonth()]+' '+x.getFullYear()}
function ago(t){const d=Math.round((MRV.tmax-t)/DAY);if(d<=0)return'latest day';if(d===1)return'1 day earlier';return fmt(d)+' days earlier'}
const WINS=[{k:'day',label:'Latest day',d:1},{k:'w1',label:'7 days',d:7},{k:'w4',label:'30 days',d:30},{k:'all',label:'Whole season',d:0}];
function pickWin(){const n=k=>{const w=WINS.find(x=>x.k===k);const from=w.d?MRV.tmax-(w.d-1)*DAY:0;return MRV.visits.filter(v=>v.t>=from).length};
  MRV.win=(n('day')>=40?'day':n('w1')>=40?'w1':n('w4')>=40?'w4':'all')}
function winFrom(){const w=WINS.find(x=>x.k===MRV.win)||WINS[1];return w.d?MRV.tmax-(w.d-1)*DAY:0}
function inWin(v){return v.t>=winFrom()}
function winVisits(){const from=winFrom();
  return MRV.visits.filter(v=>v.t>=from
    &&(!state.sel||v.farm===state.sel)
    &&(!state.village||(v.farm&&byKey[v.farm]&&(byKey[v.farm].village||'Unknown')===state.village)))}
function checkedPop(){return MRV.visits.filter(v=>(!state.sel||v.farm===state.sel)
  &&(!state.village||(v.farm&&byKey[v.farm]&&(byKey[v.farm].village||'Unknown')===state.village))).length}
function flagList(){
  return MRV.flags.filter(f=>{const v=MRV.byId[f.id];if(!v)return false;
    if(MRV.rule&&f.rule!==MRV.rule)return false;
    if(state.sel&&v.farm!==state.sel)return false;
    if(state.village&&!(v.farm&&byKey[v.farm]&&(byKey[v.farm].village||'Unknown')===state.village))return false;
    return true})}
function vName(v){const f=v.farm&&byKey[v.farm];
  return f?(f.farmer||('Farm '+f.key)):(v.farmLabel||'Unidentified farm')}
function vPlace(v){const f=v.farm&&byKey[v.farm];
  return f?((f.village||'—')+' · plot '+f.key):(v.villageLabel||'no village')}
function photoSrc(v){if(!v.photo)return'';
  return /^https?:|^api\//.test(v.photo)?v.photo:('photos/pipe/'+v.photo+'.jpg')}
function sevDot(id){const fl=MRV.byVisit[id];if(!fl||!fl.length)return'';
  const s=fl.some(f=>f.sev==='high')?'high':fl.some(f=>f.sev==='med')?'med':'low';
  return`<span class="fdot ${s}" title="${fl.length} check${fl.length===1?'':'s'} to look at"></span>`}
function lastVisit(key){const l=MRV.byFarm[key];return l&&l.length?l[l.length-1]:null}

/* ---------- map ---------- */
const visitLayer=L.layerGroup(),flagLayer=L.layerGroup();
const PIN_CAP=700;
function mrvColor(f){
  if(state.module==='flags'||state.module==='geocheck'){
    const list=MRV.byFarm[f.key]||[];
    let worst=0;list.forEach(v=>{(MRV.byVisit[v.id]||[]).forEach(fl=>{worst=Math.max(worst,fl.sev==='high'?3:fl.sev==='med'?2:1)})});
    return worst===3?'#E0765C':worst===2?'#E7B23C':worst===1?'#6E837A':'#4FC0A0';
  }
  const lv=lastVisit(f.key);if(!lv)return'#5C6B64';
  const d=(MRV.tmax-lv.t)/DAY;
  return d<=1?'#7BC24C':d<=7?'#4FC0A0':d<=14?'#E7B23C':'#D08A4E';
}
function mrvMapSync(){
  visitLayer.clearLayers();flagLayer.clearLayers();
  if(!isMRV()){map.removeLayer(visitLayer);map.removeLayer(flagLayer);return}
  const verify=state.module==='flags'||state.module==='geocheck';
  // flagList() is newest first and the cap walks backwards, so reverse it to pin the newest
  const src=verify?flagList().map(f=>MRV.byId[f.id]).filter(Boolean).reverse():winVisits();
  const seen=new Set();const pts=[];
  for(let i=src.length-1;i>=0&&pts.length<PIN_CAP;i--){const v=src[i];
    if(seen.has(v.id))continue;seen.add(v.id);if(v.lon==null)continue;pts.push(v)}
  const layer=verify?flagLayer:visitLayer;
  pts.forEach(v=>{
    const fl=MRV.byVisit[v.id]||[];
    const sev=fl.some(f=>f.sev==='high')?'#E0765C':fl.some(f=>f.sev==='med')?'#E7B23C':'#15C0D6';
    const m=L.circleMarker([v.lat,v.lon],{radius:verify?6:5,color:'#fff',weight:1.3,fillColor:sev,fillOpacity:.95});
    m.bindTooltip(vName(v)+' · '+fmt(v.cm,1)+' cm · '+dLabel(v.date),{direction:'top'});
    m.on('click',()=>openVisit(v.id));
    m.addTo(layer);
    if(v.offBy!=null&&v.farm&&byKey[v.farm]&&byKey[v.farm].centroid){const c=byKey[v.farm].centroid;
      L.polyline([[v.lat,v.lon],[c[1],c[0]]],{color:'#E0765C',weight:1.4,dashArray:'4 4',opacity:.85}).addTo(layer)}
  });
  map.addLayer(layer);map.removeLayer(verify?visitLayer:flagLayer);
}

/* ---------- stage chrome ---------- */
let BRAND_SUB=null;                  // whatever the page's own brand line says, kept for the Report stage
function buildStages(){
  $('#stages').innerHTML=STAGES.map(s=>`<button data-s="${s.k}" aria-selected="${s.k===state.stage}"><span class="si">${s.icon}</span>${s.label}<span class="ss">${s.sub}</span></button>`).join('');
  document.querySelectorAll('#stages button').forEach(b=>b.onclick=()=>setStage(b.dataset.s));
  const sub=document.querySelector('.brandbar .s');
  const st=STAGES.find(s=>s.k===state.stage);
  if(sub){if(BRAND_SUB===null)BRAND_SUB=sub.textContent;
    sub.textContent=state.stage==='report'?BRAND_SUB:st.sub.toUpperCase()}
}
function setStage(k){
  if(state.stage===k)return;
  state.stage=k;try{localStorage.setItem('fa-stage',k)}catch(e){}
  state.module=STAGES.find(s=>s.k===k).tabs[0];
  MRV.sel=null;MRV.limit=60;MRV.rule='';
  buildStages();rebuildOverlays();buildTabs();render();scrollTopReset();
  if(state.sel==null)fitModule();
}
function mrvChrome(){
  const M=MODULES[state.module];
  const n=state.module==='flags'||state.module==='geocheck'?flagList().length:winVisits().length;
  $('#maplabel').innerHTML=`<div class="t">${M.icon} ${M.label}</div><div class="s">${state.sel&&byKey[state.sel]?(byKey[state.sel].farmer||('Plot '+state.sel)):(state.village||'All villages')} · ${fmt(n)} ${state.module==='flags'||state.module==='geocheck'?'to look at':('reading'+(n===1?'':'s'))}</div>`;
  const key=[['#7BC24C','Read on the latest day'],['#4FC0A0','Within a week'],['#E7B23C','1–2 weeks ago'],['#D08A4E','Over 2 weeks'],['#5C6B64','Never read']];
  const vkey=[['#E0765C','Needs a look'],['#E7B23C','Worth checking'],['#4FC0A0','Nothing found']];
  const rows=(state.module==='flags'||state.module==='geocheck'?vkey:key);
  $('#maplegend').innerHTML=`<div class="lt">${state.module==='flags'||state.module==='geocheck'?'Checks by farm':'Last reading'}</div><div class="cats">${rows.map(r=>`<span><i style="background:${r[0]}"></i>${r[1]}</span>`).join('')}</div>`;
}

/* ---------- views ---------- */
function srcBar(){
  const live=MRV.live;
  const when=MRV.visits.length?dLabel(MRV.visits[MRV.visits.length-1].date):'—';
  return`<div class="srcbar ${live?'islive':''}"><span class="dot"></span>
    <span>${live?'<b>Live from the field form</b>':'<b>'+(MRV.season||'Readings on file')+'</b>'} · newest reading ${when} · ${fmt(MRV.visits.length)} visits</span>
    <span class="sp"></span><button onclick="window.__mrvRefresh()">Refresh</button></div>
    ${MRV.partial?`<div class="srcbar" style="margin-top:-6px"><span>Part of this season has been read so far. The figures below cover the visits already loaded.</span></div>`:''}
    ${live?'':`<div class="srcbar" style="margin-top:-6px"><span>${MRV.note||'Connect the field form to stream this season’s visits as they are submitted.'}${MRV.pipeKind==='inferred'?' Which pipe each reading came from is not in these records, so a farm’s readings on one date are listed against its registered pipes in order.':''}</span></div>`}`;
}
function winRow(){
  return`<div class="winrow">`+WINS.map(w=>`<button data-w="${w.k}" aria-selected="${w.k===MRV.win}">${w.label}</button>`).join('')+
    (state.sel?`<button data-w="clear" style="margin-left:auto">✕ ${byKey[state.sel]?(byKey[state.sel].farmer||('Plot '+state.sel)):'farm'}</button>`:'')+`</div>`;
}
function bindWin(){
  content.querySelectorAll('.winrow button').forEach(b=>b.onclick=()=>{
    if(b.dataset.w==='clear'){state.sel=null}else{MRV.win=b.dataset.w}
    MRV.limit=60;render()});
}
function vrowHtml(v){
  const ph=photoSrc(v);
  const dry=v.cm!=null&&v.cm<=0;
  return`<div class="vrow ${dry?'dry':''} ${MRV.byVisit[v.id]?'flagged':''}" data-v="${v.id}">
    ${ph?`<img class="vth" loading="lazy" src="${ph}" alt="">`:`<div class="vnop">📷</div>`}
    <div><div class="vt">${vName(v)}</div>
      <div class="vs">${sevDot(v.id)}<span>${dLabel(v.date)}${v.time?' · '+v.time:''}</span><span>${vPlace(v)}</span>${v.pipe?`<span>pipe ${v.pipe}</span>`:''}${v.surveyor?`<span>${v.surveyor}</span>`:''}</div></div>
    <div><div class="vcm">${v.cm==null?'—':fmt(v.cm,1)}</div><div class="vcmu">CM</div></div></div>`;
}
function bindRows(){content.querySelectorAll('.vrow').forEach(el=>el.onclick=()=>openVisit(el.dataset.v))}
function mrvOpenFarm(k,mod){state.sel=k;MRV.sel=null;MRV.limit=60;setModule(mod);const f=byKey[k];
  if(f&&f.centroid)try{map.setView([f.centroid[1],f.centroid[0]],Math.max(map.getZoom(),15))}catch(e){}}
function openVisit(id){MRV.sel=id;const v=MRV.byId[id];
  if(v&&v.lon!=null){try{map.setView([v.lat,v.lon],Math.max(map.getZoom(),16))}catch(e){}}
  render();scrollTopReset()}

function streamView(){
  const all=winVisits();const list=all.slice().reverse();
  const shownRows=list.slice(0,MRV.limit);
  const cm=all.map(v=>v.cm).filter(isNum);
  const farms=new Set(all.map(v=>v.farm).filter(Boolean));
  const pipes=new Set(all.map(v=>(v.farm||'')+'/'+v.pipe));
  const dry=cm.filter(x=>x<=0).length;
  const fl=all.filter(v=>(MRV.byVisit[v.id]||[]).some(x=>x.sev!=='low')).length;
  content.innerHTML=`<h2>${state.sel?vName({farm:state.sel}):'Field visits'}</h2>
  <div class="lede">${MRV.live?'Every pipe reading as it comes in from the field — the level in the pipe, the photo taken beside it and the place it was recorded.'
    :'Every pipe reading on file, one visit at a time — the level in the pipe, the photo of that farm’s pipe and the point the pipe is registered at.'}</div>
  ${srcBar()}${winRow()}
  <div class="kpis">
    <div class="kpi"><div class="n num">${fmt(all.length)}</div><div class="k">readings</div></div>
    <div class="kpi"><div class="n num">${fmt(farms.size)}</div><div class="k">farms visited</div></div>
    <div class="kpi"><div class="n num">${fmt(pipes.size)}</div><div class="k">pipes read</div></div>
    <div class="kpi"><div class="n num">${cm.length?fmt(cm.reduce((a,b)=>a+b,0)/cm.length,1):'—'}<span class="u">cm</span></div><div class="k">average level</div></div>
    <div class="kpi"><div class="n num">${fmt(dry)}</div><div class="k">dry-pipe readings</div></div>
    <div class="kpi"><div class="n num">${fmt(fl)}</div><div class="k">need a look</div></div>
  </div>
  ${all.length?`<div class="card"><h3>Reading by reading</h3><div class="sub">Newest first. Tap a reading to see the photo, the exact point and that farm’s season.</div>
    <div class="stream">${shownRows.map(vrowHtml).join('')}</div>
    ${list.length>shownRows.length?`<button class="more" id="more">Show ${fmt(Math.min(60,list.length-shownRows.length))} more of ${fmt(list.length)}</button>`:''}</div>`
   :`<div class="empty">No readings in this window.</div>`}`;
  bindWin();bindRows();
  const m=$('#more');if(m)m.onclick=()=>{MRV.limit+=60;render()};
}

function pipeGauge(cm){
  const H=96,W=34,depth=30;                                    // a 30 cm pipe, half of it in the ground
  const v=Math.max(0,Math.min(depth,cm==null?0:cm));
  const soil=H*0.5;const h=(v/depth)*H;
  return`<svg class="pipeart" width="${W}" height="${H+14}" viewBox="0 0 ${W} ${H+14}">
   <rect x="0" y="${soil+7}" width="${W}" height="${H-soil+7}" fill="${cssv('--soil')}" opacity=".22"/>
   <rect x="7" y="7" width="${W-14}" height="${H}" rx="3" fill="${cssv('--panel-3')}" stroke="${cssv('--line-2')}"/>
   <rect x="8.5" y="${7+H-h}" width="${W-17}" height="${h}" rx="2" fill="${cssv('--water')}" opacity=".85"/>
   <line x1="0" y1="${soil+7}" x2="${W}" y2="${soil+7}" stroke="${cssv('--soil')}" stroke-width="1.5"/>
   <text x="${W/2}" y="${H+13}" text-anchor="middle" font-size="8" font-weight="800" fill="${cssv('--faint')}" font-family="Nunito">PIPE</text></svg>`;
}
function visitCard(){
  const v=MRV.byId[MRV.sel];if(!v){MRV.sel=null;render();return}
  const f=v.farm&&byKey[v.farm];
  const list=v.farm?(MRV.byFarm[v.farm]||[]):[];
  const i=list.indexOf(v);
  const fl=MRV.byVisit[v.id]||[];
  const ph=photoSrc(v);
  const pts=list.filter(x=>x.cm!=null).map(x=>[Math.round((x.t-MRV.tmin)/DAY),x.cm]);
  const loc=v.lon==null?`<span class="chip hi">${MRV.gpsKind==='visit'?'No location recorded':'No pipe location on file'}</span>`
    :v.offBy!=null?`<span class="chip hi">${fmt(v.offBy)} m outside the field</span>`
    :v.nearEdge!=null?`<span class="chip">Within ${GPS_SLOP} m of the boundary</span>`
    :v.inside?`<span class="chip">Inside the field boundary</span>`:`<span class="chip">No boundary on file to check against</span>`;
  const done=!!MRV.checked[v.id];
  content.innerHTML=`<button class="back" id="back">← Back to ${state.module==='flags'||state.module==='geocheck'?'the checks':'the stream'}</button>
  <div class="fhead"><div class="r1"><h2>${vName(v)}</h2><div class="sub">${dLabel(v.date)}${v.time?' at '+v.time:''} · ${vPlace(v)}</div></div>
    <div class="r2">${v.pipe?`<span class="chip">Pipe ${v.pipe}</span>`:''}${v.surveyor?`<span class="chip">${v.surveyor}</span>`:''}${loc}<span class="chip">${ago(v.t)}</span></div></div>
  ${fl.length?fl.map(x=>`<div class="vbanner ${x.sev==='high'?'high':x.sev==='med'?'med':'ok'}"><b>${ruleText(x.rule).label}.</b> ${x.msg} ${ruleText(x.rule).why}</div>`).join('')
    :`<div class="vbanner ok"><b>Nothing to query.</b> This reading passed every check.</div>`}
  <div class="card"><h3>The reading</h3>
    <div class="vgauge">${pipeGauge(v.cm)}
      <div><div class="gv">${v.cm==null?'—':fmt(v.cm,1)} <span class="gu">CM</span></div>
      <div class="gt">${v.cm==null?'No level was entered.':v.cm<=0?'The pipe was dry — the field had drawn down below the pipe, the point at which AWD calls for the next irrigation.'
        :v.cm<=5?'A low level. The field is close to the point where AWD calls for the next irrigation.'
        :v.cm<=15?'Water standing in the pipe, the field still wet after irrigation or rain.'
        :v.cm<=20?'Water standing on the field, the depth left after an irrigation or heavy rain.'
        :'A high level — the field was flooded well above the depth AWD works in.'}</div></div></div>
    ${v.meter!=null||v.m3!=null?`<div class="facts" style="margin-top:12px">${v.meter!=null?`<span class="fk">Water meter</span><span class="fv">${fmt(v.meter,1)}</span>`:''}${v.m3!=null?`<span class="fk">Metered that day</span><span class="fv">${fmt(v.m3,1)} m³/ac</span>`:''}</div>`:''}
    ${v.note?`<div class="gt" style="margin-top:10px">“${v.note}”</div>`:''}</div>
  ${ph?`<div class="card"><h3>${MRV.photoKind==='visit'?'Photo taken at the pipe':'The pipe on this farm'}</h3><div class="sub">${MRV.photoKind==='visit'?'Taken by the surveyor at this visit.':'The photo on file for this farm\u2019s pipe. Live visits carry the photo taken that day.'}</div><div class="photos one"><img src="${ph}" alt="pipe photo" onclick="window.__lb(this.src)"></div></div>`
     :`<div class="card"><h3>Photo</h3><div class="empty">${MRV.photoKind==='visit'?'No photo came with this visit.':'No pipe photo is on file for this farm.'}</div></div>`}
  <div class="card"><h3>${MRV.gpsKind==='visit'?'Where it was recorded':'Where the pipe is'}</h3>
    <div class="facts"><span class="fk">Latitude</span><span class="fv">${v.lat==null?'—':v.lat.toFixed(6)}</span>
      <span class="fk">Longitude</span><span class="fv">${v.lon==null?'—':v.lon.toFixed(6)}</span>
      <span class="fk">Field boundary</span><span class="fv">${v.lon==null?'not checked':v.offBy!=null?fmt(v.offBy)+' m outside':v.nearEdge!=null?fmt(v.nearEdge)+' m outside, inside the '+GPS_SLOP+' m tolerance':v.inside?'point is inside':'no boundary on file'}</span>
      ${f&&f.size_acres!=null?`<span class="fk">Field size</span><span class="fv">${fmt(f.size_acres,2)} acres</span>`:''}</div>
    ${v.lon!=null?`<div class="gt" style="margin-top:9px">${MRV.gpsKind==='visit'?'The surveyor\u2019s point is marked on the map.':'The pipe point from the project map is marked on the map.'} ${v.offBy!=null?'The dashed line runs from it to the field it is recorded against.':''}</div>`:''}</div>
  ${pts.length>1?(()=>{const mxv=Math.max(5,Math.ceil(Math.max(...pts.map(p=>p[1]))/5)*5);
    return`<div class="card chartcard"><h3>This farm through the season</h3><div class="sub">Every reading on file, in centimetres. The dashed line marks the visit you are looking at.</div>
    ${tline(pts,{color:cssv('--water'),y0:0,y1:mxv,yticks:ticks(mxv),xmax:Math.max(...pts.map(p=>p[0])),ytitle:'cm',xtitle:'days into the record',ref:v.cm,refLabel:'this reading'})}</div>`})():''}
  <button class="okbtn ${done?'on':''}" id="ok">${done?'✓ Checked — tap to undo':'Mark as checked'}</button>
  <div class="vnav"><button id="prev" ${i<=0?'disabled':''}>← Earlier visit</button><button id="next" ${i<0||i>=list.length-1?'disabled':''}>Later visit →</button></div>`;
  $('#back').onclick=()=>{MRV.sel=null;render();scrollTopReset()};
  $('#ok').onclick=()=>{if(MRV.checked[v.id])delete MRV.checked[v.id];else MRV.checked[v.id]=1;saveChecked();render()};
  const p=$('#prev'),n=$('#next');
  if(p)p.onclick=()=>{if(i>0)openVisit(list[i-1].id)};
  if(n)n.onclick=()=>{if(i>=0&&i<list.length-1)openVisit(list[i+1].id)};
}

function pipesView(){
  const from=winFrom();
  let rows=FARMS.filter(f=>MRV.byFarm[f.key]&&(!state.sel||f.key===state.sel)&&(!state.village||(f.village||'Unknown')===state.village)).map(f=>{
    const all=MRV.byFarm[f.key];const win=all.filter(v=>v.t>=from);
    const lv=all[all.length-1];
    const pipes=new Set(all.map(v=>v.pipe));
    const flags=all.reduce((n,v)=>n+((MRV.byVisit[v.id]||[]).length),0);
    return{f,n:all.length,win:win.length,lv,pipes:pipes.size,flags,cm:lv?lv.cm:null}});
  rows.sort((a,b)=>b.lv.t-a.lv.t||b.n-a.n);
  if(!rows.length&&!never.length){content.innerHTML=`<h2>Farms &amp; pipes</h2>${srcBar()}${winRow()}<div class="empty">No farm here has a reading on file.</div>`;bindWin();return}
  const never=FARMS.filter(f=>!MRV.byFarm[f.key]&&(!state.sel||f.key===state.sel)&&(!state.village||(f.village||'Unknown')===state.village)&&(f.water||f.meter||(f.survey&&f.survey.farmer)));
  const mx=Math.max(1,...rows.map(r=>r.n));
  content.innerHTML=`<h2>Farms &amp; pipes</h2>
  <div class="lede">Who has been read, when, and how often. Tap a farm to pull the stream and the map down to it.</div>
  ${srcBar()}${winRow()}
  <div class="kpis">
    <div class="kpi"><div class="n num">${fmt(rows.length)}</div><div class="k">farms with readings</div></div>
    <div class="kpi"><div class="n num">${fmt(rows.filter(r=>r.win).length)}</div><div class="k">read in this window</div></div>
    <div class="kpi"><div class="n num">${fmt(never.length)}</div><div class="k">never read</div></div>
  </div>
  <div class="card"><h3>Every farm, latest first</h3><div class="sub">The bar is how many readings that farm has on file.</div>
    ${rows.map(r=>`<div class="covrow" data-k="${r.f.key}">
      <div><div class="cn">${r.f.farmer||('Farm '+r.f.key)} ${r.flags?`<span class="fdot ${r.flags>2?'high':'med'}"></span>`:''}</div>
        <div class="cs">${r.f.village||'—'} · plot ${r.f.key} · ${fmt(r.pipes)} pipe${r.pipes===1?'':'s'} · last read ${dLabel(r.lv.date)}</div></div>
      <div class="cb"><i style="width:${Math.max(6,r.n/mx*100)}%"></i></div>
      <div class="cv" style="color:${r.cm!=null&&r.cm<=2?cssv('--soil'):cssv('--water')}">${r.cm==null?'—':fmt(r.cm,1)}</div></div>`).join('')||'<div class="empty">No readings yet.</div>'}
  </div>
  ${never.length?`<div class="card"><h3>No reading on file</h3><div class="sub">These farms are in the Atlas but no visit has come in for them.</div>
    ${never.slice(0,40).map(f=>`<div class="covrow" data-k="${f.key}"><div><div class="cn">${f.farmer||('Farm '+f.key)}</div><div class="cs">${f.village||'—'} · plot ${f.key}</div></div><div></div><div class="cv" style="color:var(--faint)">—</div></div>`).join('')}
    ${never.length>40?`<div class="empty">and ${fmt(never.length-40)} more</div>`:''}</div>`:''}`;
  bindWin();
  content.querySelectorAll('.covrow').forEach(el=>el.onclick=()=>mrvOpenFarm(el.dataset.k,'visits'));
}

function flagsView(){
  const list=flagList();
  const open=list.filter(f=>!MRV.checked[f.id]);
  const hi=open.filter(f=>f.sev==='high').length,md=open.filter(f=>f.sev==='med').length,lo=open.filter(f=>f.sev==='low').length;
  const shownF=list.slice(0,MRV.limit);
  content.innerHTML=`<h2>Verification</h2>
  <div class="lede">Every reading is put through the same ${fmt(RULE_ORDER.filter(ruleRuns).length)} checks the moment it arrives. What follows is what did not pass.</div>
  ${srcBar()}${state.sel?winRow():''}
  <div class="kpis">
    <div class="kpi"><div class="n num">${fmt(checkedPop())}</div><div class="k">readings checked</div></div>
    <div class="kpi"><div class="n num" style="color:#E0765C">${fmt(hi)}</div><div class="k">need a look</div></div>
    <div class="kpi"><div class="n num" style="color:${cssv('--gold')}">${fmt(md)}</div><div class="k">worth checking</div></div>
    <div class="kpi"><div class="n num">${fmt(lo)}</div><div class="k">minor</div></div>
    <div class="kpi"><div class="n num">${fmt(list.length-open.length)}</div><div class="k">marked checked</div></div>
  </div>
  <div class="card"><h3>What was looked for</h3><div class="sub">Tap a check to see only those readings.</div>
    ${RULE_ORDER.map(k=>{const runs=ruleRuns(k),n=list.filter(f=>f.rule===k).length;
      return`<div class="rulerow" data-r="${k}" aria-selected="${MRV.rule===k}">
        <span class="fdot ${runs?(RULES[k].sev==='high'?'high':RULES[k].sev==='med'?'med':'low'):'low'}"></span>
        <div><div class="rl">${ruleText(k).label}</div><div class="rd">${ruleText(k).why}${runs?'':' These records do not carry what this check needs, so it has not run.'}</div></div>
        <div class="rc">${runs?fmt(n):'—'}</div></div>`}).join('')}
    ${MRV.rule?`<button class="more" id="clearrule">Show every check again</button>`:''}</div>
  <div class="card"><h3>${MRV.rule?ruleText(MRV.rule).label:'Everything flagged'}</h3><div class="sub">${fmt(list.length)} reading${list.length===1?'':'s'}, newest first.</div>
    ${shownF.map(f=>{const v=MRV.byId[f.id];
      return`<div class="flagcard ${f.sev==='high'?'high':f.sev==='med'?'med':'low'} ${MRV.checked[f.id]?'done':''}" data-v="${f.id}">
        <div class="fw">${ruleText(f.rule).label} — ${vName(v)}</div>
        <div class="fm">${f.msg} · ${dLabel(v.date)} · ${vPlace(v)}</div></div>`}).join('')||'<div class="empty">Nothing flagged here.</div>'}
    ${list.length>shownF.length?`<button class="more" id="more">Show ${fmt(Math.min(60,list.length-shownF.length))} more of ${fmt(list.length)}</button>`:''}</div>`;
  content.querySelectorAll('.rulerow').forEach(el=>el.onclick=()=>{MRV.rule=MRV.rule===el.dataset.r?'':el.dataset.r;MRV.limit=60;render()});
  content.querySelectorAll('.flagcard').forEach(el=>el.onclick=()=>openVisit(el.dataset.v));
  const cr=$('#clearrule');if(cr)cr.onclick=()=>{MRV.rule='';render()};
  const m=$('#more');if(m)m.onclick=()=>{MRV.limit+=60;render()};
}

function geoView(){
  const vs=MRV.visits.filter(v=>(!state.sel||v.farm===state.sel)
    &&(!state.village||(v.farm&&byKey[v.farm]&&(byKey[v.farm].village||'Unknown')===state.village)));
  const noGps=vs.filter(v=>v.lon==null);
  const outside=vs.filter(v=>v.offBy!=null);
  const inside=vs.filter(v=>v.inside);
  const nobound=vs.filter(v=>v.lon!=null&&!v.inside&&v.offBy==null);
  const pct=vs.length?inside.length/vs.length*100:0;
  const byFarmOut={};outside.forEach(v=>{(byFarmOut[v.farm]=byFarmOut[v.farm]||[]).push(v)});
  const worst=Object.keys(byFarmOut).map(k=>({k,n:byFarmOut[k].length,
    d:Math.round(byFarmOut[k].reduce((a,v)=>a+v.offBy,0)/byFarmOut[k].length)})).sort((a,b)=>b.d-a.d).slice(0,25);
  content.innerHTML=`<h2>Location check</h2>
  <div class="lede">${MRV.gpsKind==='visit'?'Each visit carries the GPS point the surveyor stood on.':'Each reading is placed at the pipe point held in the project map.'} Every point is tested against the field boundary that farm was mapped with, allowing ${GPS_SLOP} m for GPS drift.</div>
  ${srcBar()}${state.sel?winRow():''}
  <div class="kpis">
    <div class="kpi"><div class="n num">${fmt(pct,1)}<span class="u">%</span></div><div class="k">inside the boundary</div></div>
    <div class="kpi"><div class="n num" style="color:#E0765C">${fmt(outside.length)}</div><div class="k">outside</div></div>
    <div class="kpi"><div class="n num" style="color:#E0765C">${fmt(noGps.length)}</div><div class="k">${MRV.gpsKind==='visit'?'no point saved':'no pipe on file'}</div></div>
    <div class="kpi"><div class="n num">${fmt(nobound.length)}</div><div class="k">no boundary to test</div></div>
  </div>
  ${outside.length?`<div class="card"><h3>Furthest from the field</h3><div class="sub">Average distance between the recorded point and the mapped boundary.</div>
    ${worst.map(w=>{const f=byKey[w.k];return`<div class="covrow" data-k="${w.k}"><div><div class="cn">${f?(f.farmer||('Farm '+f.key)):w.k}</div>
      <div class="cs">${f?(f.village||'—'):''} · ${fmt(w.n)} visit${w.n===1?'':'s'} outside</div></div><div></div>
      <div class="cv" style="color:#E0765C">${fmt(w.d)} m</div></div>`}).join('')}</div>`:
    `<div class="card"><h3>Furthest from the field</h3><div class="empty">Every point with a boundary to test against fell inside it.</div></div>`}
  ${noGps.length?`<div class="card"><h3>${MRV.gpsKind==='visit'?'Visits with no point saved':'Readings with no pipe on file'}</h3><div class="sub">${fmt(noGps.length)} reading${noGps.length===1?'':'s'} across ${fmt(new Set(noGps.map(v=>v.farm)).size)} farm${new Set(noGps.map(v=>v.farm)).size===1?'':'s'}. Newest first — tap to open.</div>
    <div class="stream">${noGps.slice().reverse().slice(0,25).map(vrowHtml).join('')}</div></div>`:''}
  ${nobound.length?`<div class="card"><h3>No boundary on file</h3><div class="sub">These visits have a point but the farm has no mapped field to test it against. Adding the boundary to the project map closes the check.</div>
    <div class="empty">${fmt(nobound.length)} reading${nobound.length===1?'':'s'} across ${fmt(new Set(nobound.map(v=>v.farm)).size)} farm${new Set(nobound.map(v=>v.farm)).size===1?'':'s'}.</div></div>`:''}`;
  content.querySelectorAll('.covrow').forEach(el=>el.onclick=()=>{MRV.rule='outside';mrvOpenFarm(el.dataset.k,'flags')});
  bindWin();bindRows();
}

function mrvRender(){
  if(!MRV.loaded){content.innerHTML=`<h2>Field visits</h2><div class="empty">Reading the field records…</div>`;return}
  if(!MRV.visits.length){content.innerHTML=`<h2>Field visits</h2>
    <div class="empty">${MRV.live?'The field form is connected. No visit has been submitted to it yet — readings appear here as they arrive.'
      :'No visits to show.'+(MRV.err?'<br>'+MRV.err:'')+'<br><br>Connect the field form in Settings to stream this season.'}</div>`;return}
  if(MRV.sel!=null){visitCard();return}
  if(state.module==='visits')streamView();
  else if(state.module==='pipes')pipesView();
  else if(state.module==='flags')flagsView();
  else geoView();
}
window.__mrvRefresh=()=>{MRV.loaded=false;render();loadVisits(true)};
