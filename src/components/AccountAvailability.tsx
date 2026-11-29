import {useEffect,useState} from 'react';
import {api} from '../services/api';

type Availability={deposit:boolean|null;trade:boolean|null;withdraw:boolean|null};
/** Informational snapshots only; each action still performs its own server checks. */
export default function AccountAvailability({onBeforeNavigate}:{onBeforeNavigate:()=>boolean}){
 const [state,setState]=useState<Availability>({deposit:null,trade:null,withdraw:null});
 const [busy,setBusy]=useState(true),[revision,setRevision]=useState(0);
 useEffect(()=>{
  let active=true;setBusy(true);setState({deposit:null,trade:null,withdraw:null});
  const flag=(value:unknown)=>typeof value==='boolean'?value:null;
  void Promise.allSettled([
   api<{liveEnabled:boolean}>('funding').then(r=>flag(r.liveEnabled)),
   api<{enabled:boolean}>('inventory-trading').then(r=>flag(r.enabled)),
   api<{submissionEnabled:boolean}>('withdrawals').then(r=>flag(r.submissionEnabled)),
  ]).then(results=>{if(!active)return;const values=results.map(r=>r.status==='fulfilled'?r.value:null);setState({deposit:values[0],trade:values[1],withdraw:values[2]});setBusy(false);});
  return()=>{active=false;};
 },[revision]);
 const label=(value:boolean|null)=>busy?'Checking…':value===null?'Status unavailable':value?'Enabled · checks apply':'Not enabled';
 return <section className="account-availability" aria-label="Account service availability" aria-busy={busy}>
  <details className="account-service-disclosure" open={window.matchMedia('(min-width:901px)').matches}><summary>Service availability <span>Eligibility checks apply</span></summary><div className="account-service-body"><div className="account-service-links"><a onClick={event=>{if(!onBeforeNavigate())event.preventDefault();}} href="#funding">Crypto deposits: {label(state.deposit)}</a><a onClick={event=>{if(!onBeforeNavigate())event.preventDefault();}} href="#dashboard?section=portfolio">Internal trading: {label(state.trade)}</a><a onClick={event=>{if(!onBeforeNavigate())event.preventDefault();}} href="#withdrawals">Withdrawal requests: {label(state.withdraw)}</a></div>
  <button type="button" className="db-btn ghost" disabled={busy} onClick={()=>setRevision(v=>v+1)}>Refresh availability</button>
  <small>Service flags are not transaction approval. Review current eligibility, limits and asset support in each flow. Bank deposit availability is separate.</small></div></details>
 </section>;
}
