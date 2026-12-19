import {Suspense,lazy,useEffect,useRef,useState} from 'react';
import {api} from '../services/api';
import Icon from './Icon';
const SupportPage=lazy(()=>import('../pages/SupportPage'));
import './message-notifications.css';

type Incoming={event_id:string;created_at:string};
const soundKey='invemon-message-sound';
const readSound=()=>{try{return localStorage.getItem(soundKey)==='on';}catch{return false;}};

export default function MessageNotifications({userId}:{userId:string}){
 const [open,setOpen]=useState(false),[chatOpen,setChatOpen]=useState(false),[count,setCount]=useState(0),[error,setError]=useState(false),[sound,setSound]=useState(readSound),[soundReady,setSoundReady]=useState(false),[soundError,setSoundError]=useState('');
 const [announcement,setAnnouncement]=useState('');
 const seen=useRef<Set<string>|null>(null),baseline=useRef(0),audio=useRef<AudioContext|null>(null),soundRef=useRef(sound);
 soundRef.current=sound;
 async function unlock(){
  try{
   const context=audio.current||new AudioContext();audio.current=context;
   if(context.state!=='running')await context.resume();
   const ready=context.state==='running';setSoundReady(ready);return ready;
  }catch{setSoundReady(false);return false;}
 }
 function tone(){
  const context=audio.current;if(!context||context.state!=='running')return;
  try{const start=context.currentTime,osc=context.createOscillator(),gain=context.createGain();osc.type='sine';osc.frequency.setValueAtTime(660,start);osc.frequency.setValueAtTime(880,start+.1);gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(.09,start+.025);gain.gain.exponentialRampToValueAtTime(.0001,start+.3);osc.connect(gain);gain.connect(context.destination);osc.start(start);osc.stop(start+.31);}catch{/* Visual notifications remain available. */}
 }
 useEffect(()=>{
  const activate=()=>{if(soundRef.current&&audio.current?.state!=='running')void unlock();};
  document.addEventListener('pointerdown',activate);document.addEventListener('keydown',activate);
  return()=>{document.removeEventListener('pointerdown',activate);document.removeEventListener('keydown',activate);if(audio.current){void audio.current.close().catch(()=>{});audio.current=null;}};
 },[]);
 useEffect(()=>{
  let active=true,inFlight=false;seen.current=null;setCount(0);setOpen(false);setError(false);
  const poll=async()=>{
   if(inFlight)return;inFlight=true;
   try{
    const result=await api<{events:Incoming[];serverTime:string}>('support?view=message-alerts');
    if(!active)return;
    if(!Number.isFinite(Date.parse(result.serverTime))||!Array.isArray(result.events)||result.events.some(e=>!e||typeof e.event_id!=='string'||!Number.isFinite(Date.parse(e.created_at))))throw new Error('Invalid response');
    setError(false);
    if(seen.current===null){seen.current=new Set(result.events.map(e=>e.event_id));baseline.current=Date.parse(result.serverTime);return;}
    const fresh=result.events.filter(e=>!seen.current!.has(e.event_id)&&Date.parse(e.created_at)>=baseline.current);
    for(const event of result.events)seen.current.add(event.event_id);
    if(seen.current.size>1000)seen.current=new Set(result.events.map(e=>e.event_id));
    if(fresh.length){setCount(value=>Math.min(999,value+fresh.length));setAnnouncement(fresh.length===1?'New message received.':`${fresh.length} new messages received.`);setOpen(true);if(soundRef.current)tone();}
   }catch{if(active)setError(true);}finally{inFlight=false;}
  };
  void poll();const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void poll();},15000);
  const visible=()=>{if(document.visibilityState==='visible')void poll();};document.addEventListener('visibilitychange',visible);
  return()=>{active=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
 },[userId]);
 async function toggleSound(){
  if(sound){soundRef.current=false;setSound(false);setSoundError('');try{localStorage.setItem(soundKey,'off');}catch{}return;}
  if(!await unlock()){setSoundError('Your browser blocked sound. Interact with the page and try again.');return;}
  soundRef.current=true;setSound(true);setSoundError('');try{localStorage.setItem(soundKey,'on');}catch{}tone();
 }
 return <div className="message-alerts">
  <span className="message-alerts-live" role="status" aria-live="polite">{announcement}</span>
  {open&&<section className="message-alerts-panel" aria-label="Message notifications">
   <div className="message-alerts-heading"><strong>{count?'New messages':'Messages'}</strong><button type="button" aria-label="Close message notifications" onClick={()=>setOpen(false)}><Icon name="close" size={17}/></button></div>
   <p>{count?`${count===999?'999+':count} new message${count===1?'':'s'} since you opened this page.`:'Your conversations are available in Messages.'}</p>
   {error&&<p className="message-alerts-error" role="status">Message alerts are unavailable. They will retry automatically.</p>}
   <button type="button" className="message-alerts-open" onClick={()=>{setCount(0);setAnnouncement('');setOpen(false);setChatOpen(true);}}>Open chat <Icon name="arrow" size={15}/></button>
   <button type="button" className="message-alerts-sound" onClick={()=>void toggleSound()}>{sound?'Turn notification sound off':'Enable notification sound'}</button>
   {sound&&!soundReady&&<small>Click anywhere on the page to enable sound in this browser.</small>}{soundError&&<small role="status">{soundError}</small>}
  </section>}
  {chatOpen&&<div className="message-chat-overlay" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setChatOpen(false);}}><section className="message-chat-window" role="dialog" aria-modal="true" aria-label="Invemon support chat"><header className="message-chat-header"><span className="message-chat-avatar"><Icon name="message" size={19}/></span><div><strong>Invemon support</strong><small>Account messages</small></div><button type="button" className="message-chat-close" aria-label="Close support chat" onClick={()=>setChatOpen(false)}><Icon name="close" size={18}/></button></header><Suspense fallback={<p role="status">Loading your messages…</p>}><SupportPage signedIn onBack={()=>setChatOpen(false)} onLogin={()=>setChatOpen(false)} isAdmin={false} compact/></Suspense></section></div>}
  <button type="button" className={`message-alerts-trigger${count?' has-new':''}`} aria-label={`Open support chat${count?`, ${count===999?'999 or more':count} new messages`:''}${error?', alerts unavailable':''}`} aria-expanded={chatOpen} onClick={()=>setChatOpen(value=>!value)} title="Open support chat">
   <Icon name="message" size={24}/>{count>0&&<span aria-hidden="true">{count>9?'9+':count}</span>}
  </button>
 </div>;
}
