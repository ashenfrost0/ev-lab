import { useEffect, useRef, useState } from 'react';
import { labFetch } from './socket';
import { useHud } from './store';

export function HandsFree(){
  const enabled=useHud(s=>s.conn==='online'&&s.settings?.voice.wake_word);
  const native=useHud(s=>s.telemetry?.wake?.level||0);
  const [level,setLevel]=useState(0),[state,show]=useState('Starting microphone'),[attempt,retry]=useState(0);
  const ctxRef=useRef<AudioContext|null>(null);
  useEffect(()=>{
    if(!enabled){show('Microphone paused');setLevel(0);return;}
    let alive=true,ctx:AudioContext|undefined,stream:MediaStream|undefined,node:ScriptProcessorNode|undefined,gain:GainNode|undefined;
    let speech:Int16Array[]=[],pre:Int16Array[]=[],quiet=0,floor=.00045,release=()=>{};
    let chain=Promise.resolve(),pending=0;
    const resume=()=>{if(ctx?.state==='suspended')void ctx.resume().catch(()=>{});};
    window.addEventListener('pointerdown',resume);
    async function start(){
      try{
        stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
        if(!alive){stream.getTracks().forEach(t=>t.stop());return;}
        ctx=new AudioContext({sampleRate:16000});ctxRef.current=ctx;node=ctx.createScriptProcessor(4096,1,1);gain=ctx.createGain();gain.gain.value=0;
        ctx.createMediaStreamSource(stream).connect(node);node.connect(gain);gain.connect(ctx.destination);
        const status=()=>show(ctx?.state==='running'?'Hands-free listening':'Enable HUD microphone');
        ctx.onstatechange=()=>{if(alive)status();};status();resume();
        node.onaudioprocess=e=>{
          if(!alive||!ctx)return;
          const samples=e.inputBuffer.getChannelData(0);let rms=0;
          for(const v of samples)rms+=v*v;
          rms=Math.sqrt(rms/samples.length);setLevel(Math.min(1,rms*18));
          const pcm=Int16Array.from(samples,v=>Math.round(Math.max(-1,Math.min(1,v))*32767));
          const loud=rms>Math.max(.0008,floor*2.3);
          if(!speech.length&&!loud){pre.push(pcm);if(pre.length>2)pre.shift();floor+=(rms-floor)*.08;return;}
          if(!speech.length){speech=pre;pre=[];}
          speech.push(pcm);quiet=loud?0:quiet+1;
          if(quiet<2&&speech.length<36)return;
          const clip=new Int16Array(speech.reduce((n,a)=>n+a.length,0));let at=0;
          for(const a of speech){clip.set(a,at);at+=a.length;}speech=[];quiet=0;
          if(pending>=2)return;
          pending++;chain=chain.then(async()=>{
            if(!alive)return;
            const r=await(await labFetch('hud-utterance',{method:'POST',body:clip.buffer})).json();
            if(alive)show(r.wake?'Hey E.V. detected':'Hands-free listening');
          }).catch(()=>{if(alive)show('HUD microphone reconnecting');}).finally(()=>{pending--;});
        };
        await new Promise<void>(resolve=>{release=resolve;});
      }catch(e){if(alive)show(e instanceof DOMException&&e.name==='NotAllowedError'?'Allow microphone in this window':'HUD microphone unavailable');}
    }
    if(navigator.locks){void navigator.locks.request('ev-hands-free',{ifAvailable:true},async lock=>{if(!alive)return;if(lock)await start();else show('Background microphone active');});}
    else void start();
    return()=>{alive=false;release();window.removeEventListener('pointerdown',resume);if(node){node.onaudioprocess=null;node.disconnect();}gain?.disconnect();stream?.getTracks().forEach(t=>t.stop());if(ctx)void ctx.close();ctxRef.current=null;};
  },[enabled,attempt]);
  const signal=Math.min(1,Math.max(native,level));
  return <div className="ev-live-mic"><div><strong>MIC INPUT</strong><span>{Math.round(signal*100)}%</span></div>
    <div className="ev-level-rail" role="meter" aria-label="Live microphone input" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(signal*100)}><i style={{width:(signal*100)+'%'}}/></div>
    {state==='Enable HUD microphone'||state.startsWith('Allow microphone')||state.includes('unavailable')?<button onClick={()=>{if(ctxRef.current)void ctxRef.current.resume();else retry(v=>v+1);}}>{state}</button>:<small>{state}</small>}</div>;
}

