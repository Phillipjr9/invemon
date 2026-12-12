import SecureCorrespondence from '../components/SecureCorrespondence';
import AdminPasswordGate,{SuperAdminContext} from '../components/AdminPasswordGate';
import {useContext,useEffect,useState,type FormEvent} from 'react';
import useSupportStream from '../hooks/useSupportStream';
import PasswordInput from '../components/PasswordInput';
import ChatContactNumbers from '../components/ChatContactNumbers';
import {api,accountAction} from '../services/api';
import {Wordmark} from './HomePage';
import './support.css';

type Ticket={id:string;subject:string;message?:string;status:string;revision:number;created_at:string;updated_at:string;customer_email?:string};
type Message={id:string;actor_role:string;visibility:string;message:string;created_at:string};
const statuses=['open','in_progress','waiting','resolved','closed'];
const date=(value:string)=>new Date(value).toLocaleString();
const statusLabel=(value:string)=>value.replace(/_/g,' ');

export default function SupportPage({signedIn,onBack,onLogin,isAdmin=false}:{signedIn:boolean;onBack:()=>void;onLogin:()=>void;isAdmin?:boolean}){
 const superAdmin=useContext(SuperAdminContext);
 const [staff,setStaff]=useState<boolean|null>(null),[tickets,setTickets]=useState<Ticket[]>([]),[selected,setSelected]=useState('');
 const [ticket,setTicket]=useState<Ticket|null>(null),[messages,setMessages]=useState<Message[]>([]);
 const [reload,setReload]=useState(0),[loading,setLoading]=useState(false),[detailLoading,setDetailLoading]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[refreshError,setRefreshError]=useState('');
 const [draft,setDraft]=useState(''),[subject,setSubject]=useState(''),[firstMessage,setFirstMessage]=useState(''),[phoneDirty,setPhoneDirty]=useState(false);
 const [visibility,setVisibility]=useState('public'),[password,setPassword]=useState(''),[nextStatus,setNextStatus]=useState('open');
 const [secureDirty,setSecureDirty]=useState(false);
 const dirty=Boolean(draft||subject||firstMessage||password||phoneDirty||secureDirty);
 const mayLeave=()=>!dirty||window.confirm('Discard your unsent changes?');
 useEffect(()=>{const warn=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 // A change signal only triggers the same refetch the poller performs, so
 // the stream improves latency without changing how data is loaded.
 const streamState = useSupportStream(signedIn && !selected, () => setReload(value => value + 1));
 useEffect(()=>{
  if(!signedIn)return;
  let active=true,inFlight=false;setLoading(true);
  const load=async(initial=false)=>{if(inFlight)return;inFlight=true;try{const r=await api<{staff:boolean;tickets:Ticket[]}>('support');if(active){setStaff(r.staff);setTickets(r.tickets);setRefreshError('');}}catch(e){if(active){if(initial)setError(e instanceof Error?e.message:'Unable to load conversations.');else setRefreshError('Automatic updates are unavailable. Refresh to try again.');}}finally{inFlight=false;if(active&&initial)setLoading(false);}};
  void load(true);const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void load();},15000);return()=>{active=false;window.clearInterval(timer);};
 },[signedIn,reload]);
 useEffect(()=>{
  if(!selected||!signedIn){setTicket(null);setMessages([]);setDetailLoading(false);return;}
  let active=true,inFlight=false;setDetailLoading(true);setTicket(null);setMessages([]);
  const load=async(initial=false)=>{if(inFlight)return;inFlight=true;try{const r=await api<{staff:boolean;ticket:Ticket;messages:Message[]}>(`support?id=${encodeURIComponent(selected)}`);if(active){setStaff(r.staff);setTicket(r.ticket);setMessages(r.messages);if(initial)setNextStatus(r.ticket.status);setRefreshError('');}}catch(e){if(active){if(initial)setError(e instanceof Error?e.message:'Unable to load conversation.');else setRefreshError('Automatic updates are unavailable. Refresh to try again.');}}finally{inFlight=false;if(active&&initial)setDetailLoading(false);}};
  void load(true);const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void load();},15000);return()=>{active=false;window.clearInterval(timer);};
 },[selected,signedIn,reload]);
 const select=(id:string)=>{if(id===selected)return;if(!mayLeave())return;setDraft('');setSubject('');setFirstMessage('');setPassword('');setVisibility('public');setSelected(id);setError('');setNotice('');};
 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy)return;if(draft&&!window.confirm('Discard your unsent reply and start a new conversation?'))return;setBusy(true);setError('');setNotice('');
  try{const result=await accountAction('support',{subject,message:firstMessage});setSubject('');setFirstMessage('');setDraft('');setPassword('');setSelected(result.id||'');setReload(v=>v+1);setNotice('Your message was saved. Replies appear here; response times and email delivery are not guaranteed.');}
  catch(err){setError((err instanceof Error?err.message:'Unable to send message.')+' Refresh and check your conversations before retrying.');}finally{setBusy(false);}
 }
 async function update(action:'reply'|'status',event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!ticket||busy||detailLoading)return;setBusy(true);setError('');setNotice('');
  try{await api('support','POST',{action,id:ticket.id,revision:ticket.revision,message:draft,visibility,status:nextStatus,...(staff?{currentPassword:password}:{})});if(action==='reply')setDraft('');setPassword('');setReload(v=>v+1);setNotice(action==='reply'?'Message saved.':'Conversation status updated.');}
  catch(err){setError((err instanceof Error?err.message:'Unable to update conversation.')+' Refresh to reconcile before retrying. Your draft has been kept.');}finally{setBusy(false);}
 }
 const back=()=>{if(mayLeave()){if(isAdmin)window.location.hash='admin';else onBack();}};
 return <main className="support-page"><header className="support-header"><Wordmark/><nav className="support-account-nav" aria-label="Account navigation"><button className="db-btn" onClick={back}>{isAdmin?'Back to administration':'Back to dashboard'}</button></nav></header>
  <div className="support-intro"><span className="support-eyebrow">INVEMON MESSAGES</span><h1>{staff?'Customer conversations.':'Let’s talk.'}</h1><p>{staff?'Private customer conversations. Access is restricted to authorized staff.':'Send the Invemon team a message about your account, payments, or any other question. Your conversations are available to your account and authorized team members.'}</p><p>Never send passwords, identity documents, card numbers, wallet keys, or seed phrases. This is not an emergency channel or investment advice.</p></div>
  {!signedIn?<section className="support-panel"><h2>Sign in to send a message</h2><p>Conversations are available in your account.</p><button className="db-btn" onClick={onLogin}>Sign in</button></section>:<>
   <ChatContactNumbers onDirtyChange={setPhoneDirty}/>
   <SecureCorrespondence onDirtyChange={setSecureDirty}/>
   {error&&<p className="support-error" role="alert">{error} <button className="db-btn" disabled={busy} onClick={()=>{setError('');setReload(v=>v+1);}}>Refresh conversations</button></p>}
   {streamState==='unavailable'&&signedIn&&!selected&&<p className="support-notice" role="status">Live updates are paused. This page refreshes on a timer instead.</p>}{refreshError&&<p className="support-error" role="status">{refreshError}</p>}{notice&&<p className="support-notice" role="status">{notice}</p>}
   <div className="support-layout"><aside className="support-panel"><div className="support-panel-heading"><h2>{staff?'Customer conversations':'Your conversations'}</h2><button className="db-btn" disabled={busy||loading} onClick={()=>setReload(v=>v+1)}>Refresh</button></div>
    {loading&&<p role="status">Loading conversations…</p>}{!loading&&!tickets.length&&<p>No conversations yet.{staff===false&&' Start one below.'}</p>}
    <ul className="support-ticket-list">{tickets.map(item=><li key={item.id}><button disabled={busy} aria-pressed={selected===item.id} onClick={()=>select(item.id)}><strong>{item.subject}</strong><span>{statusLabel(item.status)}</span>{item.customer_email&&<small>{item.customer_email}</small>}<small>{date(item.updated_at)}</small></button></li>)}</ul>
    <p className="support-fine">Showing up to 50 most recently updated conversations.</p>
    {staff===false&&<details className="support-new" open={!tickets.length||undefined}><summary>Start a conversation</summary><form onSubmit={create} className="support-form"><label>Subject<input name="subject" minLength={3} maxLength={120} required value={subject} onChange={e=>setSubject(e.target.value)}/></label><label>Your message<textarea name="message" minLength={10} maxLength={4000} required rows={5} value={firstMessage} onChange={e=>setFirstMessage(e.target.value)}/></label><button className="db-btn" disabled={busy} type="submit">Send message</button></form></details>}
   </aside><section className="support-panel support-thread" aria-label="Conversation">
    {detailLoading?<p role="status">Loading conversation…</p>:!ticket?<div className="support-empty"><h2>Your conversations, in one place.</h2><p>Select a conversation to read messages{staff?'.':', or start a new one.'}</p></div>:<>
     <div className="support-panel-heading"><h2>{ticket.subject}</h2><span className="support-status">{statusLabel(ticket.status)}</span></div>
     <p className="support-fine">Conversation {ticket.id} · {date(ticket.created_at)}</p><article className="support-message"><span>{staff?'Customer':'You'}</span><p>{ticket.message}</p><small>{date(ticket.created_at)}</small></article>
     <ol className="support-messages">{messages.map(message=><li key={message.id}><article className={`support-message ${message.visibility==='internal'?'is-internal':''}`}><span>{message.actor_role==='staff'?'Invemon team':staff?'Customer':'You'}{message.visibility==='internal'?' · INTERNAL NOTE':''}</span><p>{message.message.replace(/^Support status updated to (open|in_progress|waiting|resolved|closed)\.$/,'Conversation status updated to $1.')}</p><small>{date(message.created_at)}</small></article></li>)}</ol>
     <p className="support-fine">Original message and up to 100 recent replies. Updates appear automatically while this page is open. Response times and email delivery are not guaranteed.</p>
     <form className="support-form" onSubmit={event=>void update('reply',event)}><label>{staff&&visibility==='internal'?'Internal note':'Your reply'}<textarea aria-label={staff&&visibility==='internal'?'Internal note':'Your reply'} required maxLength={4000} rows={4} value={draft} onChange={event=>setDraft(event.target.value)}/></label>
      {staff&&<><label>Visibility<select aria-label="Visibility" value={visibility} onChange={event=>setVisibility(event.target.value)}><option value="public">Customer-visible reply</option><option value="internal">Staff-only internal note</option></select></label><AdminPasswordGate><label>Confirm staff password<PasswordInput autoComplete="current-password" maxLength={128} required value={password} onChange={event=>setPassword(event.target.value)}/></label></AdminPasswordGate></>}
      <button className="db-btn" disabled={busy||detailLoading} type="submit">{visibility==='internal'?'Save internal note':'Send reply'}</button>
     </form>
     {staff&&<form className="support-form support-status-form" onSubmit={event=>void update('status',event)}><label>Conversation status<select aria-label="Conversation status" value={nextStatus} onChange={event=>setNextStatus(event.target.value)}>{statuses.map(value=><option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>{!superAdmin&&<p className="support-fine">Enter your staff password above to confirm a status change.</p>}<button className="db-btn" disabled={busy||(!superAdmin&&!password)||detailLoading} type="submit">Update status</button></form>}
    </>}
   </section></div>
  </>}
 </main>;
}
