import { useEffect, useState } from 'react';
import { labFetch, send } from './socket';

export function Spotify(){
 const [now,set]=useState({state:'Checking player…',track:'',artist:''}),[query,type]=useState(''),[out,say]=useState('');
 useEffect(()=>{let live=true;async function poll(){try{const s=await(await labFetch('spotify')).json();if(live)set(s);}catch{if(live)say('Windows playback session unavailable.');}}void poll();const timer=setInterval(poll,3000);return()=>{live=false;clearInterval(timer);};},[]);
 async function control(action:string){try{const r=await(await labFetch('spotify/'+action,{method:'POST'})).json();say(r.text);}catch{say('Spotify could not complete that request.');}}
 return <><div className="ev-track"><small>WINDOWS PLAYER</small><h3>{now.track||'Spotify'}</h3><p>{[now.artist,now.state].filter(Boolean).join(' · ')}</p></div><div className="ev-buttons">{['previous','pause','resume','next','open'].map(a=><button key={a} onClick={()=>control(a)}>{a[0].toUpperCase()+a.slice(1)}</button>)}</div>
 <form onSubmit={e=>{e.preventDefault();if(query.trim()&&send({type:'user.message',text:'Play '+query.trim()+' on Spotify'})){say('Requested “'+query.trim()+'”. E.V. will report the result in the conversation.');type('');}}}><label>Song or artist<input placeholder="Song title and artist" value={query} onChange={e=>type(e.target.value)}/></label><button disabled={!query.trim()}>Play on Spotify</button></form><p role="status">{out}</p></>;
}
