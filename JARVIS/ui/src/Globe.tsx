import { useEffect, useMemo, useRef, useState } from 'react';
import { geoDistance, geoEquirectangular, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { feature, mesh } from 'topojson-client';
import { Globe2, Map as MapIcon, Minus, Plus, RefreshCw } from 'lucide-react';
import atlas from 'world-atlas/countries-110m.json?raw';
import { labFetch } from './socket';
import { Godseye as Publications } from './LabReview';

const topo=JSON.parse(atlas);
const land=feature(topo,topo.objects.land), borders=mesh(topo,topo.objects.countries,(a,b)=>a!==b);
const grid=geoGraticule10();
const layout=[
  ['quakes','Earthquakes','#ffae69',300],['fires','Wildfires','#fd757a',1800],
  ['space','Satellites','#50e6ea',15],['weather','Weather','#75a9ff',600],
  ['air','Civil aviation','#d9a7f7',300],['sea','Maritime AIS','#25cfa2',86400],['cams','Public cameras','#f2da78',86400],
] as const;
type Layer=typeof layout[number][0];
type Observation={title:string;lat:number;lon:number;detail:string;stamp:string;source:string;url:string};
type Feed={rows:Observation[];checked:string;cached:boolean};
type Feeds=Partial<Record<Layer,Feed>>;
type Pin=Observation&{layer:Layer;color:string;id:string};
const limit=(n:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,n));
const wrap=(n:number)=>((n+540)%360)-180;
const stamp=(s:string)=>s.length===7||s.length===4||s==='Provider page'?s:new Date(s).toLocaleString();
export function GeoWorkbench(){
  const [tab,chooseTab]=useState<'map'|'sources'>('map');
  const [visible,select]=useState<Layer[]>(['quakes','space','fires']),[feeds,store]=useState<Feeds>({});
  const [errors,markError]=useState<Partial<Record<Layer,string>>>({}),[serial,reload]=useState(0);
  const [center,orient]=useState<[number,number]>([60,20]),[zoom,scale]=useState(1),[flat,flatten]=useState(false);
  const [selection,pick]=useState(''),[term,filter]=useState(''),[local,place]=useState<[number,number]|null>(null);
  const drag=useRef<{x:number;y:number;start:[number,number];moved:boolean}|null>(null);
  const suppressClick=useRef(false);
  useEffect(()=>{labFetch('place').then(r=>r.json()).then(p=>{if(Number.isFinite(p?.lon)&&Number.isFinite(p?.lat)){place([p.lon,p.lat]);orient([p.lon,p.lat]);}}).catch(()=>{});},[]);
  useEffect(()=>{
    let live=true;const pending=new Set<Layer>();
    async function update(k:Layer){
      if(pending.has(k))return;pending.add(k);
      try{const feed=await(await labFetch('globe/'+k)).json();if(live){store(prev=>({...prev,[k]:feed}));markError(prev=>({...prev,[k]:undefined}));}}
      catch(e){if(live)markError(prev=>({...prev,[k]:e instanceof Error?e.message:'Unavailable'}));}
      finally{pending.delete(k);}
    }
    const timers=visible.map(k=>{void update(k);return setInterval(()=>void update(k),layout.find(l=>l[0]===k)![3]*1000);});
    return()=>{live=false;timers.forEach(clearInterval);};
  },[visible,serial]);
  const pins=useMemo(()=>layout.flatMap(([k,,color])=>visible.includes(k)?(feeds[k]?.rows||[]).map((r,i):Pin=>({...r,layer:k,color,id:k+':'+r.title+':'+(k==='space'?'ISS':r.lat+','+r.lon)+':'+i})):[]),[visible,feeds]);
  const selected=pins.find(p=>p.id===selection);
  const projection=useMemo(()=>flat?geoEquirectangular().rotate([-center[0],0]).scale(105*zoom).translate([340,184+center[1]*zoom]):
    geoOrthographic().rotate([-center[0],-center[1]]).scale(169*zoom).translate([340,184]),[center,flat,zoom]);
  const path=geoPath(projection);
  const shown=pins.filter(p=>flat||geoDistance(center,[p.lon,p.lat])<Math.PI/2);
  const listed=pins.filter(p=>(p.title+' '+p.source+' '+p.detail).toLowerCase().includes(term.toLowerCase()));
  const focus=(p:Pin)=>{pick(p.id);orient([p.lon,p.lat]);};
  return <div className="geo"><div className="ev-toggle"><button aria-pressed={tab==='map'} onClick={()=>chooseTab('map')}>Globe</button><button aria-pressed={tab==='sources'} onClick={()=>chooseTab('sources')}>Source search</button></div>
  {tab==='sources'?<Publications/>:<><div className="geo-layers">{layout.map(([key,label,color])=><button key={key} aria-pressed={visible.includes(key)} onClick={()=>select(v=>v.includes(key)?v.filter(k=>k!==key):[...v,key])}><i style={{background:color}}/>{label}</button>)}</div>
    <div className="geo-main"><div className="geo-chart">
    <svg viewBox="0 0 680 368" tabIndex={0} aria-label="World observations. Drag to rotate. Arrow keys rotate, plus and minus zoom."
    onPointerDown={e=>{if(e.button!==0)return;suppressClick.current=false;drag.current={x:e.clientX,y:e.clientY,start:center,moved:false};}}
    onPointerMove={e=>{const d=drag.current;if(!d)return;const x=e.clientX-d.x,y=e.clientY-d.y;if(Math.abs(x)+Math.abs(y)>3){if(!d.moved)e.currentTarget.setPointerCapture(e.pointerId);d.moved=true;suppressClick.current=true;orient([wrap(d.start[0]-x*.45/zoom),limit(d.start[1]+y*.4/zoom,-86,86)]);}}}
    onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}} onPointerLeave={()=>{if(!drag.current?.moved)drag.current=null;}}
    onKeyDown={e=>{const d=12/zoom;if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-'].includes(e.key)){e.preventDefault();if(e.key==='+'||e.key==='=')scale(v=>limit(v*1.3,.85,4));else if(e.key==='-')scale(v=>limit(v/1.3,.85,4));else orient(([x,y])=>[wrap(x+(e.key==='ArrowLeft'?-d:e.key==='ArrowRight'?d:0)),limit(y+(e.key==='ArrowUp'?d:e.key==='ArrowDown'?-d:0),-86,86)]);}}}>
    <defs><radialGradient id="ev-ocean" cx="36%" cy="22%" r="80%"><stop stopColor="#173d4e"/><stop offset=".72" stopColor="#0b2631"/><stop offset="1" stopColor="#071920"/></radialGradient></defs>
    <path d={path({type:'Sphere'})||''} fill="url(#ev-ocean)" stroke="#44848a"/>
    <path d={path(grid)||''} fill="none" stroke="#28515b" strokeWidth=".6"/><path d={path(land)||''} fill="#2b5455" stroke="#79a7a1" strokeWidth=".65"/>
    <path d={path(borders)||''} fill="none" stroke="#41696a" strokeWidth=".5"/>
    {shown.map(p=>{const xy=projection([p.lon,p.lat]);if(!xy)return null;const active=p.id===selection;
      return <g key={p.id} transform={'translate('+xy[0]+','+xy[1]+')'} onClick={()=>{if(!suppressClick.current)pick(p.id);}} className="geo-pin"><title>{p.title+' · '+p.source}</title><circle r={active?6:3.3} fill={p.color} opacity={active?1:.85} stroke={active?'white':'#112728'} strokeWidth=".8"/><circle r="6" fill="transparent"/></g>;})}
    </svg>
    <div className="geo-nav"><button aria-label="Zoom out" onClick={()=>scale(v=>limit(v/1.3,.85,4))}><Minus size={15}/></button><button aria-label="Zoom in" onClick={()=>scale(v=>limit(v*1.3,.85,4))}><Plus size={15}/></button>
    <button onClick={()=>flatten(v=>!v)}>{flat?<Globe2 size={15}/>:<MapIcon size={15}/>} {flat?'3D globe':'Flat map'}</button>{local&&<button onClick={()=>{orient(local);scale(1.3);}}>My region</button>}
    <button aria-label="Refresh selected feeds" onClick={()=>reload(v=>v+1)}><RefreshCw size={15}/></button></div>
    <small className="geo-caption">Natural Earth · drag to rotate · select a marker for its source</small></div>
    <aside className="geo-side">{selected?<><small>{selected.source}</small><h3>{selected.title}</h3><p>{selected.detail}</p><p>{stamp(selected.stamp)}</p><a href={selected.url} target="_blank" rel="noreferrer">Open source ↗</a></>:<><small>Selected observation</small><h3>Explore a signal</h3><p>Select a marker or a record below to see its measurement, timestamp and publisher.</p></>}
    <h4>Feed status</h4>{layout.filter(([k])=>visible.includes(k)).map(([k,label])=><div className="geo-status" key={k}><b>{label}</b><span>{errors[k]?'Unavailable':feeds[k]?(feeds[k]?.cached?'Cached · ':'')+feeds[k]!.rows.length+' records':'Loading…'}</span></div>)}
    {visible.includes('air')&&<p>FAA delay reports and annual ICAO departures by country.</p>}
    {visible.includes('sea')&&<p>Monthly AIS vessel presence, grouped into 10° regions. Each record names its reporting month.</p>}
    {visible.includes('cams')&&<p>Links open the publisher’s public landscape or pass camera.</p>}</aside></div>
    <label>Find an observation<input value={term} onChange={e=>filter(e.target.value)} placeholder="Filter by place, measurement or publisher"/></label>
    <div className="geo-list">{listed.slice(0,120).map(p=><button key={p.id} onClick={()=>focus(p)}><i style={{background:p.color}}/><span>{p.title}</span><small>{p.source}</small></button>)}</div>
    <small>{listed.length>120?'Showing the first 120 of '+listed.length+' · narrow the filter.':listed.length+' matching observations.'}</small></>}</div>;
}

