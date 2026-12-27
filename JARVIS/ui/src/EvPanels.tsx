import { useEffect, useRef, useState } from 'react';
import { CameraGestures } from './CameraGestures';
import { Aperture } from 'lucide-react';
import { labFetch, send } from './socket';
import { useHud } from './store';
const err=(e:unknown)=>e instanceof Error?e.message:String(e);
const jsonPost=(data:unknown)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
export function Scope({level,active}:{level:number;active:boolean}) {
  const ref=useRef<HTMLCanvasElement>(null);
  const amp=useRef(level);amp.current=level;
  useEffect(()=>{
    const canvas=ref.current;if(!canvas) return;
    const ctx=canvas.getContext('2d');if(!ctx) return;
    let id=0; const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    function draw(ms:number) {
      if(!canvas||!ctx) return;
      const side=Math.max(1,canvas.clientWidth),dpr=Math.min(devicePixelRatio,2);
      if(canvas.width!==Math.round(side*dpr)){canvas.width=Math.round(side*dpr);canvas.height=canvas.width;}
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,side,side);
      const c=side/2,t=reduced?0:ms/1450,r=side*.247;ctx.translate(c,c);
      for(const rad of [.34,.405,.468]){ctx.strokeStyle='rgba(78,174,159,.22)';ctx.lineWidth=.75;ctx.beginPath();ctx.arc(0,0,side*rad,0,2*Math.PI);ctx.stroke();}
      for(let k=0;k<80;k++){const a=k*Math.PI/40,rr=.405*side;ctx.strokeStyle=k%10===0?'#4a9b8b':'#264641';ctx.beginPath();ctx.moveTo(Math.cos(a)*rr,Math.sin(a)*rr);ctx.lineTo(Math.cos(a)*(rr+(k%10===0?7:2)),Math.sin(a)*(rr+(k%10===0?7:2)));ctx.stroke();}
      const glow=ctx.createRadialGradient(0,0,0,0,0,r*1.35);glow.addColorStop(0,'rgba(39,229,155,.17)');glow.addColorStop(.65,'rgba(12,112,83,.09)');glow.addColorStop(1,'rgba(8,40,31,0)');ctx.fillStyle=glow;ctx.fillRect(-side/2,-side/2,side,side);
      ctx.beginPath();ctx.arc(0,0,r*.49,0,2*Math.PI);ctx.fillStyle='rgba(31,210,133,.13)';ctx.fill();
      for(let line=0;line<2;line++){ctx.beginPath();for(let j=0;j<=420;j++){const a=j/420*2*Math.PI;const b=(.043+Math.min(1,amp.current)*.08+(active?.017:0));const rad=r*(1+b*Math.sin(7*a+t*1.3+line*.4)+.025*Math.cos(11*a-t)+.018*Math.sin(3*a+t*.67));const x=rad*Math.cos(a),y=rad*Math.sin(a);if(j===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.closePath();ctx.lineWidth=line?1.2:2.3;ctx.strokeStyle=line?'rgba(98,248,215,.35)':'#45f4a1';ctx.shadowColor='#24ee8d';ctx.shadowBlur=line?0:10;ctx.stroke();}
      ctx.shadowBlur=0;id=requestAnimationFrame(draw);
    } id=requestAnimationFrame(draw);return()=>cancelAnimationFrame(id);
  },[active]);
  return <canvas ref={ref} className="ev-scope" aria-label="E.V. activity waveform"/>;
}

export function Camera() {
  const video=useRef<HTMLVideoElement>(null), stream=useRef<MediaStream|null>(null),alive=useRef(true);
  const [status,set]=useState('Camera off'),[live,on]=useState(false),[busy,working]=useState(false);
  function stop(){stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;if(video.current)video.current.srcObject=null;on(false);set('Camera off');}
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;stream.current?.getTracks().forEach(t=>t.stop());};},[]);
  async function start(){working(true);try{const s=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:960}},audio:false});if(!alive.current){s.getTracks().forEach(t=>t.stop());return;}stream.current=s;if(video.current)video.current.srcObject=s;on(true);set('Preview live · on this PC');}catch(e){set(err(e));}finally{working(false);}}
  async function inspect(){const v=video.current;if(!v?.videoWidth)return;working(true);try{const c=document.createElement('canvas');c.width=Math.min(720,v.videoWidth);c.height=Math.round(v.videoHeight*c.width/v.videoWidth);c.getContext('2d')?.drawImage(v,0,0,c.width,c.height);const blob=await new Promise<Blob|null>(r=>c.toBlob(r,'image/jpeg',.82));if(!blob)throw Error('Camera frame unavailable');const data=await(await labFetch('inspect',{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob})).json();set(data.text);}catch(e){set(err(e));}finally{working(false);}}
  return <><div className="ev-camera"><video autoPlay playsInline muted ref={video}/>{!live&&<Aperture size={52}/>}</div><p aria-live="polite">{status}</p><div className="ev-buttons"><button disabled={busy} onClick={live?stop:start}>{live?'Stop camera':'Start camera'}</button><button disabled={!live||busy} onClick={inspect}>Inspect frame</button></div>{live && <CameraGestures video={video}/>}</>;
}

export function Fabricator(){
  const [kind,mode]=useState('stl'),[w,width]=useState('20'),[h,height]=useState('20'),[a,extra]=useState('5'),[status,set]=useState('');
  const [actual,measure]=useState('19.8');
  function switchMode(s:string){mode(s);width(s==='stl'?'20':'80');height(s==='stl'?'20':'55');extra(s==='stl'?'5':'8');set('');}
  async function save(){try{const r=await labFetch('draw/'+kind,jsonPost({width:Number(w),height:Number(h),extra:Number(a)}));const url=URL.createObjectURL(await r.blob());const link=document.createElement('a');link.href=url;link.download=kind==='stl'?'ev-calibration-block.stl':'ev-utility-patch.svg';link.click();setTimeout(()=>URL.revokeObjectURL(url),6000);set('Exported '+link.download);}catch(e){set(err(e));}}
  return <><div className="ev-toggle">{['stl','svg'].map(s=><button key={s} aria-pressed={kind===s} onClick={()=>switchMode(s)}>{s==='stl'?'3D printer':'Sewing bench'}</button>)}</div>
  <div className="ev-print"><svg viewBox="0 0 590 136" role="img" aria-label={kind==='stl'?'Calibration block drawing':'Seam allowance drawing'}><g stroke="currentColor" fill="none" transform="translate(12,4)"><path d="M10 89l77 27 85-30-79-27z M10 89v8l77 28 85-31v-8 M29 91V29l78-23 47 15v67 M29 29l48 16 77-24 M77 45v68 M33 84l74-22 36 13-76 25z M47 39l71-21 M89 27v18l9 3 9-4V24 M97 48v14l-3 5 M147 35l18-5"/><ellipse cx="164" cy="27" rx="9" ry="16"/><ellipse cx="166" cy="27" rx="3" ry="6"/><path strokeDasharray="2 3" d="M162 11q-38-13-62 14 M176 70h42"/></g><g transform="translate(152,0)">{kind==='stl'?<g fill="none" stroke="currentColor"><path fill="#164d3c" d="M104 56l103-34 102 35-106 37z"/><path fill="#103429" d="M104 56v24l99 38V94z"/><path fill="#0b271e" d="M203 94l106-37v24l-106 37z"/><path strokeDasharray="3 4" d="M90 93l105 40m23-9l106-38"/></g>:<g fill="none" stroke="currentColor"><rect x="105" y="15" width="200" height="106" rx="2"/><rect x="123" y="31" width="164" height="74" strokeDasharray="5 4"/><path d="M91 15v106m-5-106h10m-10 106h10"/></g>}</g></svg></div>
  <h3>{kind==='stl'?'Calibration block':'Utility patch'}</h3><p>{kind==='stl'?'A solid test piece for checking printed dimensions. STL units are millimeters.':'The outer line is the cut edge. The dashed line is the finished seam. Print at 100% scale.'}</p>
  <div className="ev-fields">{[[kind==='stl'?'Width':'Finished width',w,width],[kind==='stl'?'Depth':'Finished height',h,height],[kind==='stl'?'Height':'Seam allowance',a,extra]].map(([label,v,setter])=><label key={String(label)}>{String(label)} · mm<input type="number" step=".1" min="0" value={String(v)} onChange={e=>(setter as (v:string)=>void)(e.target.value)}/></label>)}</div>
  {kind==='stl'&&<label className="ev-measure">Measured width after printing · mm<input type="number" value={actual} step=".1" min=".01" onChange={e=>measure(e.target.value)}/><small>{Number(actual)>0&&Number(w)>0?'X scale correction: '+(Number(w)/Number(actual)*100).toFixed(2)+'%':'Enter the measured width.'}</small></label>}
  <button onClick={save}>Export {kind.toUpperCase()}</button><p role="status">{status}</p></>;
}

export function Calc(){const [q,type]=useState('12 / 470'),[out,set]=useState('');return <form onSubmit={async e=>{e.preventDefault();try{set((await(await labFetch('calculate?q='+encodeURIComponent(q))).json()).result);}catch(e){set(err(e));}}}><p>Arithmetic, roots, logs and trigonometry. Use radians for angles.</p><label>Expression<input value={q} onChange={e=>type(e.target.value)}/></label><button>Calculate</button><output className="ev-answer">{out}</output></form>;}
export function Brain(){const settings=useHud(s=>s.settings);const [key,type]=useState(''),[ok,agree]=useState(false),[message,set]=useState(''),[busy,work]=useState(false);
  async function connect(){work(true);try{await labFetch('gemini',jsonPost({key,free_project:ok}));type('');set('Gemini connected. Local fallback is ready.');}catch(e){set(err(e));}finally{work(false);}}
  return <><p>Chat uses the fast model. Research, learning and design use the larger response budget. Arithmetic runs directly on the PC.</p><dl className="ev-details"><dt>Chat / automation</dt><dd>{settings?.privacy_mode==='hybrid'?'Gemini 3.1 Flash-Lite':'Qwen 2.5 · 1.5B'}</dd><dt>Research / engineering</dt><dd>{settings?.privacy_mode==='hybrid'?'Gemini 3.5 Flash-Lite':'Qwen 3 · 4B'}</dd></dl>
  <a href="https://aistudio.google.com/api-keys" target="_blank" rel="noreferrer">Open Google AI Studio ↗</a><label>Gemini API key<input type="password" autoComplete="off" value={key} onChange={e=>type(e.target.value)}/></label><label className="ev-check"><input type="checkbox" checked={ok} onChange={e=>agree(e.target.checked)}/>This Google project has billing disabled.</label><div className="ev-buttons"><button disabled={!ok||!key||busy} onClick={connect}>Connect Gemini</button><button onClick={()=>{send({type:'settings.set',patch:{privacy_mode:'local'}});set('Using the local models.');}}>Use local models</button></div><p role="status">{message}</p><button onClick={async()=>{try{await labFetch('quit',{method:'POST'});set('Lab stopped. You may close this window.');}catch(e){set(err(e));}}}>Quit E.V. Lab</button></>;
}



