import {useCallback,useEffect,useState,useRef} from 'react';
import {api} from '../services/api';
import './secure-correspondence.css';
type Notice={id:string;title:string;body:string};
export default function AccountNotices(){
 const epoch=useRef(0);
 const [rows,setRows]=useState<Notice[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>{const current=++epoch.current;try{const r=await api<{notices:Notice[]}>('communications?view=notices');if(current!==epoch.current)return;if(!Array.isArray(r.notices))throw new Error();setRows(r.notices);setError('');}catch{if(current===epoch.current)setError('Account notices are unavailable.');}},[]);
 useEffect(()=>{void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load();},60000);const changed=()=>void load();window.addEventListener('invemon-notices-changed',changed);return()=>{epoch.current++;clearInterval(timer);window.removeEventListener('invemon-notices-changed',changed);};},[load]);
 if(!rows.length&&!error)return null;
 return <section className="db-card account-notices secure-correspondence" aria-label="Targeted account notices"><h2>Account notices</h2>{error&&<p>{error} <button className="db-btn" disabled={busy} onClick={()=>void load()}>Retry account notices</button></p>}{rows.slice(0,10).map(n=><article key={n.id}><h3>{n.title}</h3><p className="secure-message-text">{n.body}</p><button className="db-btn" disabled={busy} onClick={async()=>{setBusy(true);try{await api('communications','POST',{operation:'notice.dismiss',requestId:crypto.randomUUID(),noticeId:n.id});await load();window.dispatchEvent(new Event('invemon-notices-changed'));}catch{setError('Unable to dismiss notice. Please retry.');}finally{setBusy(false);}}}>Dismiss notice</button></article>)}{rows.length>10&&<p>More notices are available in Activity → Secure messages.</p>}</section>;
}
