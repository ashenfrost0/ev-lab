import { useEffect, useRef, useState } from 'react';
import { labFetch, send } from './socket';
import { useHud } from './store';
import { BrowserMic } from './BrowserMic';

const errorText=(e:unknown)=>e instanceof Error?e.message:'The request failed.';
const post=(data?:unknown):RequestInit=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
type Source={title:string;url:string;publisher:string;date:string;excerpt:string};
type Search={checked:string;sources:Source[];unavailable:string[]};
export function Godseye(){
  const [query,edit]=useState(''),[out,result]=useState<Search|null>(null),[busy,work]=useState(false),[error,fail]=useState('');
  async function search(){work(true);fail('');result(null);
    try{result(await(await labFetch('godseye?q='+encodeURIComponent(query.trim()))).json());}
    catch(e){fail(errorText(e));}finally{work(false);}}
  return <><p>Search public encyclopedia records and scholarly publications. Each result links to its source.</p>
    <form onSubmit={e=>{e.preventDefault();void search();}}><label>Public research topic<input value={query} onChange={e=>edit(e.target.value)} maxLength={200} placeholder="e.g. Judo competition rules"/></label>
    <button disabled={busy||query.trim().length<2}>{busy?'Searching…':'Search sources'}</button></form>
    <p role="status">{error|| (out?out.sources.length+' records · checked '+new Date(out.checked).toLocaleTimeString():'')}</p>
    {!!out?.unavailable.length&&<p>Unavailable on this request · {out.unavailable.join(', ')}</p>}
    {out?.sources.map(r=><a className="ev-article" key={r.url} href={r.url} target="_blank" rel="noreferrer">{r.title}<small>{r.publisher} · {r.date||'Date unavailable'}</small><span>{r.excerpt}</span></a>)}</>;
}

type Frame={second:number;jpeg:string};
type FileSummary={scope:string;topics:string[];passages:{where:string;text:string}[]};
type Review={style:string;confidence:string;timeline:{second:number;cue:string;posture:string}[];practice:string[]};
function ready(el:HTMLMediaElement,event:string,start:()=>void){
  return new Promise<void>((resolve,reject)=>{
    const done=(e?:Event)=>{clearTimeout(timer);el.removeEventListener(event,done);el.removeEventListener('error',bad);if(e?.type==='error')reject(new Error('This video codec could not be read. Try an MP4 or WebM clip.'));else resolve();};
    const bad=()=>done(new Event('error'));
    const timer=setTimeout(bad,12000); el.addEventListener(event,done,{once:true});el.addEventListener('error',bad,{once:true});start();
  });
}
function snapshot(canvas:HTMLCanvasElement,media:CanvasImageSource,w:number,h:number,second:number):Frame{
  const scale=Math.min(1,720/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Image preview is unavailable.');
  ctx.drawImage(media,0,0,canvas.width,canvas.height);
  return {second,jpeg:canvas.toDataURL('image/jpeg',0.75).split(',')[1]};
}
async function sample(file:File):Promise<Frame[]>{
  const canvas=document.createElement('canvas');
  if(file.type.startsWith('image/')||/\.(jpe?g|png|webp)$/i.test(file.name)){
    const bitmap=await createImageBitmap(file);
    try{return [snapshot(canvas,bitmap,bitmap.width,bitmap.height,0)];}finally{bitmap.close();}
  }
  const url=URL.createObjectURL(file),v=document.createElement('video');v.preload='auto';v.muted=true;
  try{
    await ready(v,'loadeddata',()=>{v.src=url;v.load();});
    if(!(v.duration>0)||!Number.isFinite(v.duration)||v.duration>86400)throw Error('Choose a video with a readable duration under 24 hours.');
    const frames:Frame[]=[],count=Math.min(10,Math.max(1,Math.ceil(v.duration*2)));
    for(let i=0;i<count;i++){
      const target=v.duration*(i+0.5)/count;
      if(Math.abs(v.currentTime-target)>0.005)await ready(v,'seeked',()=>{v.currentTime=target;});
      frames.push(snapshot(canvas,v,v.videoWidth,v.videoHeight,Number(target.toFixed(3))));
    }
    return frames;
  }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
}
export function Files(){
  const hybrid=useHud(s=>s.settings?.privacy_mode==='hybrid');
  const [file,label]=useState(''),[frames,pics]=useState<Frame[]>([]),[summary,read]=useState<FileSummary|null>(null),[report,show]=useState<Review|null>(null);
  const [busy,work]=useState(false),[status,set]=useState('');
  const run=useRef(0);
  useEffect(()=>()=>{run.current++;},[]);
  async function select(f?:File){
    const id=++run.current;label(f?.name||'');pics([]);read(null);show(null);set('');work(false);if(!f)return;
    work(true);set('Reading on this PC…');
    try{
      if(/\.(pdf|txt|md|csv|json|log)$/i.test(f.name)){
        if(f.size>8*1024*1024)throw Error('Choose a document under 8 MiB.');
        const r=await(await labFetch('documents/'+(/\.pdf$/i.test(f.name)?'pdf':'text'),{method:'POST',body:f})).json();
        if(id===run.current){read(r);set('Local document review');}
      }else if(/\.(mp4|webm|mov|m4v|jpe?g|png|webp)$/i.test(f.name)){
        if(f.size>512*1024*1024)throw Error('Choose a clip or image under 512 MiB.');
        const cut=await sample(f);if(id===run.current){pics(cut);set('Preview ready on this PC');}
      }else throw Error('Choose a supported document, image, or video.');
    }catch(e){if(id===run.current)set(errorText(e));}finally{if(id===run.current)work(false);}
  }
  async function analyze(){const id=run.current;work(true);set('Reviewing visible sport cues…');
    try{const r=await(await labFetch('film',post({frames,send_to_gemini:true}))).json();if(id===run.current){show(r);set('Frame review complete');}}
    catch(e){if(id===run.current)set(errorText(e));}finally{if(id===run.current)work(false);}}
  return <><label>Choose a file from this PC<input type="file" accept=".pdf,.txt,.md,.csv,.json,.log,.mp4,.webm,.mov,.m4v,.jpg,.jpeg,.png,.webp" onChange={e=>void select(e.target.files?.[0])}/></label>
    <p>Documents are read locally. For martial-arts footage, preview the sampled frames and send them to Gemini for a style and form review. Short clips of a single sequence give clearer results.</p>
    {file&&<strong className="ev-filename">{file}</strong>}<p role="status">{status}</p>
    {summary&&<><p>{summary.scope}</p>{!!summary.topics.length&&<p>Topics · {summary.topics.join(', ')}</p>}<h3>Key passages</h3>{summary.passages.map((r,i)=><p key={i}><b>{r.where}</b><br/>{r.text}</p>)}</>}
    {frames.length>0&&<><div className="ev-filmstrip">{frames.map((f,i)=><figure key={i}><img src={'data:image/jpeg;base64,'+f.jpeg} alt={'Sample '+(i+1)}/><figcaption>{f.second.toFixed(2)} s</figcaption></figure>)}</div>
    <button disabled={!hybrid||busy} onClick={analyze}>Send {frames.length} {frames.length===1?'frame':'frames'} to Gemini for review</button>{!hybrid&&<p>Enable the free Gemini connection in Brain to review frames.</p>}</>}
    {report&&<><h3>{report.style}</h3><p>{report.confidence} confidence · based on sampled stills</p><h3>Visible evidence</h3>{report.timeline.map((r,i)=><p key={i}><b>{r.second.toFixed(2)} s</b> · {r.cue} · {r.posture}</p>)}<h3>Practice feedback</h3>{report.practice.map(s=><p key={s}>{s}</p>)}</>}</>;
}

export function Voice(){
  const calibration=useHud(s=>s.calibration);
  const wake=useHud(s=>s.integrations?.wake),level=useHud(s=>s.telemetry?.wake?.level||0),enabled=useHud(s=>s.settings?.voice.wake_word);
  const [devices,list]=useState<{name:string}[]>([]),[selected,choose]=useState(''),[msg,set]=useState('');
  useEffect(()=>{labFetch('microphones').then(r=>r.json()).then(v=>{list(v.devices);choose(v.selected);}).catch(e=>set(errorText(e)));},[]);
  async function change(name:string){try{await labFetch('microphones?name='+encodeURIComponent(name),{method:'POST'});choose(name);set('Microphone updated.');}catch(e){set(errorText(e));}}
  async function action(path:string){try{await labFetch(path,{method:'POST'});set(path==='listen'?'Listening for your command…':'Playing Amy on the Windows output.');}catch(e){set(errorText(e));}}
  return <><label>Microphone<select value={selected} onChange={e=>void change(e.target.value)}><option value="">Windows default input</option>{devices.map(d=><option key={d.name}>{d.name}</option>)}</select></label>
    <p>{wake?.device||'Waiting for microphone'} · {wake?.state||'offline'}</p>
    <label>Input level<meter min={0} max={1} value={level}/></label>
    <p>{wake?.error||(!enabled?'Wake microphone paused.':wake?.silent?'No input signal. Speak and watch the meter. Check the laptop mic-mute key or choose another input.':'Say “Hey E.V., what time is it?” or use Listen now.')}</p>
    <div className="ev-buttons"><button onClick={()=>send({type:'settings.set',patch:{voice:{wake_word:!enabled}}})}>{enabled?'Pause microphone':'Enable microphone'}</button>
    <button disabled={!enabled||wake?.speech!=='ready'} onClick={()=>void action('listen')}>Listen now</button></div>
    <BrowserMic/><h3>Your wake phrase</h3><p>Teach E.V. how you pronounce its name. During training, say “Hey E.V.” five times, leaving a pause between each.</p>
    <button disabled={!enabled||wake?.speech!=='ready'||calibration.state==='listening'} onClick={()=>send({type:'wake.calibrate'})}>Teach my wake phrase</button>
    {calibration.state==='listening'&&<p role="status">Listening for five examples for up to 30 seconds…</p>}
    {calibration.state==='done'&&<p role="status">{calibration.items.length} examples heard. {calibration.items.length>=2?'Try your wake phrase again.':'Check the input meter and try again.'}</p>}
    <h3>Spoken replies</h3><p>Amy · female English voice · runs on this PC</p><button onClick={()=>void action('voice-sample')}>Hear Amy</button><p role="status">{msg}</p></>;
}

