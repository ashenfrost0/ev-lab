import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Aperture, AudioLines, Bell, Box, Calculator, CircleDot, MapPin, Mic, MicOff, Radio, Settings2, X } from 'lucide-react';
import { Approvals, CommandBar, Transcript } from './Console';
import { labFetch, send } from './socket';
import { useHud } from './store';
import { Brain, Calc, Camera, Fabricator, Scope } from './EvPanels';
const Globe=lazy(()=>import('./Globe').then(m=>({default:m.GeoWorkbench})));
function GeoWorkbench(){return <Suspense fallback={<p>Opening globe…</p>}><Globe/></Suspense>;}
import { Files, Voice } from './LabReview';
import { HandsFree } from './HandsFree';
import { FileSearch, ScanEye } from 'lucide-react';
import { Spotify } from './Spotify';
import './evlab.css';

type Panel='Fabricator'|'Camera'|'Neighborhood'|'Calculator'|'Brain'|'Spotify'|'Files'|'Godseye'|'Voice'|null;
type Place={name:string;region:string;country:string;method:string};
type Article={title:string;source:string;stamp:string;url:string};
type Weather={temp:number;wind:number;condition:string;stamp:string;zone:string;url:string};
type Feed<T>={data:T;stale:boolean;checked:string};
const stamp=(s:string)=>new Date(s).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const err=(e:unknown)=>e instanceof Error?e.message:String(e);
const buttons=[['Files',FileSearch],['Godseye',ScanEye],['Voice',Mic],['Fabricator',Box],['Camera',Aperture],['Spotify',AudioLines],['Calculator',Calculator],['Neighborhood',MapPin],['Brain',Settings2]] as const;
export function EvDesk(){
 const t=useHud(s=>s.telemetry),state=useHud(s=>s.agent),voice=useHud(s=>s.voice),wake=useHud(s=>s.integrations?.wake),settings=useHud(s=>s.settings),events=useHud(s=>s.events),route=useHud(s=>s.route),online=useHud(s=>s.conn==='online'),chat=useHud(s=>s.transcript);
 const [panel,pane]=useState<Panel>(null),[draft,type]=useState(''),[now,clock]=useState(new Date()),[city,edit]=useState(''),[place,loc]=useState<Place|null>(null),[weather,wx]=useState<Feed<Weather>|null>(null),[news,articles]=useState<Feed<Article[]>|null>(null),[problem,issue]=useState(''),[werr,we]=useState(''),[nerr,ne]=useState(''),[getting,wait]=useState(false),[alerts,notify]=useState(()=>localStorage.getItem('ev.alerts')==='1');
 const known=useRef<Set<string>|null>(null),dialog=useRef<HTMLDialogElement>(null),generation=useRef(0);
 const refresh=useCallback(async()=>{
   const current=++generation.current;
   const [w,n]=await Promise.allSettled(['weather','reports'].map(async kind=>(await labFetch('feed/'+kind)).json()));
   if(current!==generation.current)return;
   if(w.status==='fulfilled'){wx(w.value);we('');}else we(err(w.reason));
   if(n.status==='fulfilled'){const f=n.value as Feed<Article[]>;articles(f);ne('');
     if(known.current && alerts && !f.stale && 'Notification' in window && Notification.permission==='granted'){
       const a=f.data.find(row=>!known.current!.has(row.url));if(a)new Notification('E.V. · '+a.source,{body:a.title});
     }
     known.current=new Set(f.data.map(a=>a.url));
   }else ne(err(n.reason));
 },[alerts]);
 useEffect(()=>{if(online)labFetch('place').then(r=>r.json()).then(loc).catch(e=>issue(err(e)));},[online]);
 useEffect(()=>{if(!place||!online)return;void refresh();const i=setInterval(refresh,300000);return()=>{clearInterval(i);generation.current++;};},[place,online,refresh]);
 useEffect(()=>{const i=setInterval(()=>clock(new Date()),1000);return()=>clearInterval(i);},[]);
 useEffect(()=>{if(panel && !dialog.current?.open)dialog.current?.showModal();else if(!panel)dialog.current?.close();},[panel]);
 async function choose(approximate:boolean){wait(true);try{const r=await labFetch('place',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({city,approximate})});generation.current++;wx(null);articles(null);known.current=null;loc(await r.json());issue('');}catch(e){issue(err(e));}finally{wait(false);}}
 async function toggleNotify(){if(alerts){notify(false);localStorage.setItem('ev.alerts','0');return;}if(!('Notification' in window)){issue('Desktop notifications are unavailable in this window. Reports still refresh here.');return;}const yes=await Notification.requestPermission()==='granted';notify(yes);localStorage.setItem('ev.alerts',yes?'1':'0');if(!yes)issue('Desktop notifications are disabled in Windows or the browser.');}
 useEffect(()=>{
   if(!online)return;
   let live=true;
   const accept=(name:string)=>{if(live&&['Files','Godseye','Voice'].includes(name))pane(name as Panel);};
   const event=(e:Event)=>accept((e as CustomEvent<string>).detail);
   window.addEventListener('ev-panel',event);
   labFetch('panel').then(r=>r.json()).then(v=>accept(v.panel)).catch(()=>{});
   return()=>{live=false;window.removeEventListener('ev-panel',event);};
 },[online]);
 const mic=wake?.state==='listening'&&!wake.silent, mode=!online?'Offline':state!=='idle'?state:voice.active?'Listening':mic?'Wake armed':wake?.state==='listening'?'Mic quiet':'Standby';
 const meters:[string,number|undefined][]=[['CPU',t?.cpu_percent],['RAM',t?.ram_percent],['DISK',t?.disks[0]?.percent]];
 return <div className="ev-deck"><header className="ev-strap"><div><i className={'ev-dot '+(online?'lit':'')}/><strong>E.V. CORE</strong><span>{mode}</span></div><time>{now.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}<small>{now.toLocaleDateString([],{weekday:'short',day:'numeric',month:'long'})}</small></time><button onClick={()=>pane('Neighborhood')}><MapPin size={14}/>{weather?weather.data.temp+'° · ':''}{place?.name||'Set location'}{weather?.stale?' · cached':''}</button></header>
 <div className="ev-columns"><aside className="ev-card ev-system"><h2>System</h2>{meters.map(([k,v])=><div className="ev-meter" key={k}><label>{k}</label><i><b style={{width:(v??0)+'%'}}/></i><em>{v==null?'—':Math.round(v)+'%'}</em></div>)}
 <div className="ev-numbers"><div><strong>{t?.ram_used_gb??'—'}<small> GB</small></strong><span>Memory used</span></div><div><strong>{t?.disks[0]?.free_gb??'—'}<small> GB</small></strong><span>Disk free</span></div></div>
 <h2>Modules</h2><dl className="ev-details"><dt>Speech</dt><dd>{wake?.speech||'—'}</dd><dt>Model</dt><dd>{route?.model||'Auto route'}</dd><dt>GPU</dt><dd>{t?.gpu?.name||'No sensor'}</dd></dl>
 <h2>Workbench</h2><div className="ev-tools">{buttons.map(([label,Icon])=><button key={label} onClick={()=>pane(label)}><Icon size={15}/>{label}<span>↗</span></button>)}</div></aside>
 <section className="ev-center"><div className="ev-mark"><span>FIELD LAB</span><span>VOICE INTERFACE</span></div><Scope level={voice.active?voice.level:(t?.wake?.level||0)} active={voice.active||state!=='idle'}/><div className="ev-mode"><CircleDot size={13}/>{mode}</div><h1>Apartment lab</h1><HandsFree/><p>{voice.active?(voice.text||'Listening for your request…'):mic?'Say “Hey E.V.”':wake?.silent?'Microphone is quiet · check input in Voice':'Your workbench is open.'}</p></section>
 <aside className="ev-card ev-log"><h2>Event log</h2><div className="ev-events">{events.slice(-3).map(e=><p key={e.id}><time>{new Date(e.at).toLocaleTimeString([],{hour12:false})}</time> {e.text}</p>)}</div><h2>Conversation</h2><Approvals/>{chat.length?<Transcript onExample={type}/>:<div className="ev-greet"><b>E.V. //</b><p>I'm here. What are we building?</p><button onClick={()=>type('Run diagnostics')}>Run diagnostics ↗</button><button onClick={()=>type('Explain how to calibrate a thermistor')}>Ask an engineering question ↗</button></div>}</aside></div>
 <footer className="ev-input"><button className="ev-mic" disabled={!online} title={settings?.voice.wake_word?'Listen for a command now':'Enable the wake microphone'} onClick={async()=>{
   if(!settings?.voice.wake_word){send({type:'settings.set',patch:{voice:{wake_word:true}}});pane('Voice');return;}
   if(wake?.silent||wake?.state!=='listening'){pane('Voice');return;}
   try{await labFetch('listen',{method:'POST'});}catch{pane('Voice');}
 }}>{settings?.voice.wake_word?<Mic size={16}/>:<MicOff size={16}/>} Talk</button><CommandBar draft={draft} setDraft={type} onListening={()=>{}}/></footer>
 <dialog ref={dialog} className="ev-dialog" onCancel={()=>pane(null)} onClose={()=>pane(null)}><header><div><small>APARTMENT LAB</small><h2>{panel}</h2></div><button aria-label="Close panel" onClick={()=>pane(null)}><X size={18}/></button></header><div className="ev-dialog-body">{panel==='Files'?<Files/>:panel==='Godseye'?<GeoWorkbench/>:panel==='Voice'?<Voice/>:panel==='Spotify'?<Spotify/>:panel==='Camera'?<Camera/>:panel==='Calculator'?<Calc/>:panel==='Fabricator'?<Fabricator/>:panel==='Brain'?<Brain/>:panel==='Neighborhood'?<>
 <p>{place?[place.name,place.region,place.country].filter(Boolean).join(' · ')+' · '+place.method:'Choose a city for weather and public safety reporting.'}</p><form onSubmit={e=>{e.preventDefault();void choose(false);}}><label>City or city, country<input placeholder="Enter your city" value={city} onChange={e=>edit(e.target.value)}/></label><div className="ev-buttons"><button disabled={getting||!city.trim()}>Set city</button><button type="button" disabled={getting} onClick={()=>choose(true)}>Use network estimate</button></div></form><p role="status">{problem}</p>{place&&<><h3>Weather</h3>{weather&&<p><strong>{weather.data.temp} °C</strong> · {weather.data.condition} · wind {weather.data.wind} km/h<br/><small>{weather.stale?'Cached · ':''}{weather.data.stamp.replace('T',' ')} · {weather.data.zone} · <a href={weather.data.url} target="_blank" rel="noreferrer">Open-Meteo ↗</a></small></p>}{werr&&<p>{werr}</p>}<h3>Public reports</h3><p>Publisher reports from the past 48 hours. Refreshes every five minutes while the HUD is open.</p>{news?.data.map(a=><a className="ev-article" href={a.url} target="_blank" rel="noreferrer" key={a.url}>{a.title}<small>{a.source} · {stamp(a.stamp)}</small></a>)}{news&&!news.data.length&&<p>No matching articles in this window.</p>}{news&&<small>{news.stale?'Cached · ':''}Last checked {stamp(news.checked)}</small>}{nerr&&<p>{nerr}</p>}<div className="ev-buttons"><button onClick={refresh}><Radio size={14}/>Refresh</button><button onClick={toggleNotify}><Bell size={14}/>{alerts?'Mute alerts':'Notify on new reports'}</button></div></>}</>:<AudioLines/>}</div></dialog></div>;
}


