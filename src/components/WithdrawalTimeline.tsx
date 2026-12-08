import {useState} from 'react';
import {api} from '../services/api';

type Event={kind:string;occurred_at:string};
type Page={events:Event[];nextCursor:string|null};
const explanations:Record<string,string>={
 funds_held:'Request recorded; funds reserved. No payment was sent by this step.',
 funds_released:'Reservation released; held funds returned to the available balance. This is not an external payment.',
 debit_recorded:'Ledger debit recorded against the reservation. A ledger entry alone does not confirm receipt.',
 review_reviewing:'Review recorded as in progress.',
 review_approved:'Review recorded as approved. Approval is not payment.',
 review_rejected:'Review recorded as rejected.',
 payout_prepared:'Payout handling was prepared. This does not mean a transfer was sent.',
 payout_sent:'An operator recorded a transfer as sent. Receipt has not been independently verified here.',
 payout_completed:'An operator recorded completion. This record is not independent confirmation of receipt.',
 payout_failed:'An operator recorded an unsuccessful payout. Check the current status for whether funds were restored.',
 payout_returned:'A return was recorded and the ledger balance restored. This record is not independent proof of an external return.',
};
export default function WithdrawalTimeline({id}:{id:string}){
 const [open,setOpen]=useState(false),[events,setEvents]=useState<Event[]|null>(null),[next,setNext]=useState<string|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function load(before:string|null=null){
  if(busy)return;setBusy(true);setError('');
  try{const params=new URLSearchParams({view:'timeline',id});if(before)params.set('before',before);const page=await api<Page>(`withdrawals?${params}`);setEvents(old=>before?[...(old||[]),...page.events]:page.events);setNext(page.nextCursor);}
  catch(e){setError(e instanceof Error?e.message:'Timeline unavailable.');}finally{setBusy(false);}
 }
 return <div><button type="button" className="db-btn" aria-expanded={open} onClick={()=>{if(!open&&events===null)void load();setOpen(!open);}}>{open?'Hide':'View'} recorded timeline</button>
 {open&&<section aria-label={`Recorded timeline for withdrawal ${id}`}><p>Newest first. Events reflect account records and operator attestations, not independent confirmation of external payment or receipt. Events with the same timestamp have no guaranteed causal order. Pages are not a fixed snapshot; refresh to check current records.</p><button type="button" className="db-btn" disabled={busy} onClick={()=>void load()}>Refresh timeline</button>{busy&&<p role="status">Loading timeline…</p>}{error&&<p role="alert">{error}</p>}{events&&(!events.length?<p>No timeline events recorded.</p>:<ol>{events.map((event,index)=><li key={`${event.kind}:${event.occurred_at}:${index}`}><span>{explanations[event.kind]||'A recorded withdrawal event is available.'}</span><br/><time dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString()}</time></li>)}</ol>)}{next&&<button type="button" className="db-btn" disabled={busy} onClick={()=>void load(next)}>Load older timeline events</button>}</section>}
 </div>;
}
