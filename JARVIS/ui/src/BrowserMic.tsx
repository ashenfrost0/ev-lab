import { useEffect, useRef, useState } from 'react';
import { labFetch } from './socket';

export function BrowserMic(){
  const [on,setOn]=useState(false),[level,meter]=useState(0),[note,status]=useState('');
  const stop=useRef<((send:boolean)=>void)|null>(null),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;stop.current?.(false);};},[]);
  async function record(){
    if(stop.current)return;
    let stream:MediaStream|undefined,ctx:AudioContext|undefined,proc:ScriptProcessorNode|undefined,silent:GainNode|undefined,timer:number|undefined;
    let finished=false,peak=0,parts:Float32Array[]=[],rate=0,lease='';
    const finish=async(send:boolean)=>{
      if(finished)return;finished=true;clearTimeout(timer);proc?.disconnect();silent?.disconnect();stream?.getTracks().forEach(t=>t.stop());if(ctx)void ctx.close();
      if(lease)void labFetch('hud-mic/end?session='+lease,{method:'POST'}).catch(()=>{});
      stop.current=null;if(!alive.current)return;setOn(false);meter(0);
      if(!send)return;
      if(peak<0.0003||!rate){status('The browser also received silence. Check the laptop mic-mute key and Windows Sound → Input.');return;}
      const len=parts.reduce((n,p)=>n+p.length,0),audio=new Float32Array(len);let i=0;
      for(const p of parts){audio.set(p,i);i+=p.length;}parts=[];
      const out=new Int16Array(Math.floor(len*16000/rate));
      for(let n=0;n<out.length;n++){
        const lo=Math.floor(n*rate/16000),hi=Math.max(lo+1,Math.floor((n+1)*rate/16000));
        let sum=0;for(let k=lo;k<hi;k++)sum+=audio[k];
        out[n]=Math.round(Math.max(-1,Math.min(1,sum/(hi-lo)))*32767);
      }
      status('Transcribing on this PC…');
      try{const r=await(await labFetch('spoken-command',{method:'POST',body:out.buffer})).json();if(alive.current)status('Heard “'+r.heard+'”');}
      catch(e){if(alive.current)status(e instanceof Error?e.message:'Transcription failed.');}
    };
    stop.current=send=>{void finish(send);};setOn(true);status('Allow microphone access if Windows asks. Speak, then choose Send recording.');
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      if(finished||!alive.current){stream.getTracks().forEach(t=>t.stop());return;}
      lease=(await(await labFetch('hud-mic/start',{method:'POST'})).json()).session;
      if(finished||!alive.current){void labFetch('hud-mic/end?session='+lease,{method:'POST'}).catch(()=>{});stream.getTracks().forEach(t=>t.stop());return;}
      ctx=new AudioContext();await ctx.resume();rate=ctx.sampleRate;
      proc=ctx.createScriptProcessor(2048,1,1);silent=ctx.createGain();silent.gain.value=0;
      ctx.createMediaStreamSource(stream).connect(proc);proc.connect(silent);silent.connect(ctx.destination);
      proc.onaudioprocess=e=>{if(finished)return;const c=new Float32Array(e.inputBuffer.getChannelData(0));parts.push(c);
        let p=0;for(const v of c)p=Math.max(p,Math.abs(v));peak=Math.max(peak,p);meter(Math.min(1,p*8));};
      status('Recording locally · up to 8 seconds');timer=window.setTimeout(()=>void finish(true),8000);
    }catch(e){await finish(false);if(alive.current)status(e instanceof Error?e.message:'Browser microphone unavailable.');}
  }
  return <><h3>Try the HUD microphone</h3><p>Record one command through this window. Speech recognition runs on your PC.</p>
    <button onClick={()=>on?stop.current?.(true):void record()}>{on?'Send recording':'Record a command'}</button>
    {on&&<meter aria-label="HUD microphone level" min={0} max={1} value={level}/>}<p role="status">{note}</p></>;
}

