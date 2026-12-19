import {useCallback,useEffect,useMemo,useState} from 'react';
import {api} from '../services/api';
import {useLiveRefresh} from '../hooks/useLiveRefresh';
import Icon from './Icon';
import './admin-attention.css';

type Snapshot={asOf:string;counts:Record<string,number>;configuration:Record<string,boolean>;schema:Record<string,string[]>};
type Signal={key:string;label:string;detail:string;section:string;icon:string;tone:'warning'|'danger'};
const signals:Signal[]=[
 {key:'pending_signup_alert_jobs',label:'Sign-up alerts waiting',detail:'Jobs still need queue processing.',section:'signups',icon:'bell',tone:'warning'},
 {key:'failed_email',label:'Failed email deliveries',detail:'Inspect failures before retrying.',section:'deliveries',icon:'alert',tone:'danger'},
 {key:'unsettled_credits',label:'Finished deposits without credit',detail:'Reconcile provider evidence and ledger state.',section:'deposits',icon:'download',tone:'danger'},
 {key:'refunded_credits',label:'Refunded deposits with prior credit',detail:'Review refund and ledger records.',section:'deposits',icon:'alert',tone:'danger'},
 {key:'pending_rewards',label:'Rewards awaiting review',detail:'Review eligibility before releasing USD.',section:'promotions',icon:'gift',tone:'warning'},
 {key:'pending_withdrawals',label:'Withdrawals awaiting review',detail:'Requests remain held until reviewed.',section:'withdrawals',icon:'wallet',tone:'warning'},
 {key:'prepared_unsent',label:'Prepared payouts unresolved',detail:'Check status; never resend blindly.',section:'withdrawals',icon:'clock',tone:'danger'},
 {key:'returns_pending',label:'Payout returns unresolved',detail:'Reconcile the return before taking action.',section:'withdrawals',icon:'alert',tone:'danger'},
 {key:'sent_unconfirmed',label:'Sends without recorded outcome',detail:'Operator records are not independent proof.',section:'withdrawals',icon:'clock',tone:'warning'},
 {key:'negative_available_accounts',label:'Negative available balances',detail:'Investigate ledger and reservation integrity.',section:'operations',icon:'alert',tone:'danger'},
];
export default function AdminAttentionPanel({onSelect}:{onSelect:(section:string)=>void}){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>{setBusy(true);try{const result=await api<Snapshot>('admin?view=operations');if(!result||!result.counts||!Number.isFinite(Date.parse(result.asOf)))throw new Error('Operational snapshot is invalid.');setSnapshot(result);setError('');}catch(e){setError(e instanceof Error?e.message:'Operational snapshot unavailable.');}finally{setBusy(false);}},[]);
 useEffect(()=>{void load();},[load]);
 useLiveRefresh(load,true,60_000);
 const issues=useMemo(()=>snapshot?signals.map(signal=>({...signal,count:Number(snapshot.counts[signal.key]??0)})).filter(signal=>Number.isFinite(signal.count)&&signal.count>0).sort((a,b)=>(a.tone===b.tone?b.count-a.count:a.tone==='danger'?-1:1)):[],[snapshot]);
 const missingSchema=Object.values(snapshot?.schema||{}).flat();
 return <section className="admin-attention" aria-labelledby="admin-attention-title">
  <div className="admin-attention-heading"><div><span className="funding-eyebrow">LIVE OPERATING SIGNALS</span><h2 id="admin-attention-title">Needs attention</h2><p>{snapshot?`Snapshot ${new Date(snapshot.asOf).toLocaleString()}. Counts are system records, not proof of external settlement or custody.`:'Check operational queues and system readiness.'}</p></div><button className="db-btn ghost" type="button" onClick={()=>void load()} disabled={busy} aria-busy={busy}><Icon name="clock" size={15}/>{busy?'Checking…':'Refresh signals'}</button></div>
  {error&&<div className="admin-attention-error" role="alert"><span>{snapshot?`Could not refresh signals: ${error} The snapshot below is stale; verify each queue directly.`:error}</span><button type="button" className="db-btn ghost" onClick={()=>void load()} disabled={busy}>Retry</button></div>}
  {snapshot&&<>
   {missingSchema.length>0&&<button className="admin-attention-item is-danger" type="button" onClick={()=>onSelect('operations')}><span className="admin-attention-icon"><Icon name="alert" size={17}/></span><span className="admin-attention-copy"><strong>Database readiness gaps</strong><small>{missingSchema.length} required schema object(s) missing. Review system operations.</small></span><span className="admin-attention-count">{missingSchema.length}</span><Icon name="arrow" size={16}/></button>}
   {!issues.length&&!missingSchema.length?<div className="admin-attention-clear" role="status"><span><Icon name="check" size={18}/></span><div><strong>No tracked exceptions right now</strong><small>Routine queues may still need review. This snapshot cannot verify external payments or reserves.</small></div></div>:<div className="admin-attention-grid">{issues.map(signal=><button className={`admin-attention-item is-${signal.tone}`} type="button" key={signal.key} onClick={()=>onSelect(signal.section)}><span className="admin-attention-icon"><Icon name={signal.icon} size={17}/></span><span className="admin-attention-copy"><strong>{signal.label}</strong><small>{signal.detail}</small></span><span className="admin-attention-count">{signal.count}</span><Icon name="arrow" size={16}/></button>)}</div>}
   <p className="admin-attention-footnote">{error?'Last successful snapshot shown; refresh before relying on these counts. ':''}Updates every 60 seconds while this page is visible. Open a signal to inspect the relevant queue. Zero counts do not establish financial readiness.</p>
  </>}
 </section>;
}
