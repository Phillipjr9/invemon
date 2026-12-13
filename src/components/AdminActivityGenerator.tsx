import AdminPasswordGate from './AdminPasswordGate';
import PasswordInput from './PasswordInput';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../services/api';
import {formatLedgerUnits} from '../utils/ledger-display';
import './admin-activity-generator.css';

type Entry={journalId:string;occurredAt:string;direction:'credit'|'debit';units:string;merchant:string;category:string};
type Generation={id:string;actor_id:string;asset:string;cadence:string;per_period:number;start_date:string;end_date:string;opening_units:string;closing_units:string;credit_count:number;debit_count:number;journal_count:number;reason:string;evidence_ref:string;created_at:string;entries:Entry[]|null};
type Result={generationId:string;count:number;decimals:number;entries:Entry[];generated:boolean;notice:string};

const CADENCES:[string,string][]=[['daily','Daily'],['weekly','Weekly'],['monthly','Monthly']];
const today=()=>new Date().toISOString().slice(0,10);
const monthsAgo=(count:number)=>{const d=new Date();d.setUTCMonth(d.getUTCMonth()-count);return d.toISOString().slice(0,10);};

export default function AdminActivityGenerator({customerId,superAdmin,generatorEnabled,generations,onGenerated}:{
 customerId:string;superAdmin:boolean;generatorEnabled:boolean;generations:Generation[]|undefined;onGenerated:()=>Promise<void>|void;
}){
 const [cadence,setCadence]=useState('monthly');
 const [perPeriod,setPerPeriod]=useState('3');
 const [startDate,setStartDate]=useState(()=>monthsAgo(3));
 const [endDate,setEndDate]=useState(today);
 const [reason,setReason]=useState('');
 const [evidenceRef,setEvidenceRef]=useState('');
 const [seed,setSeed]=useState(()=>crypto.randomUUID().slice(0,8));
 const [password,setPassword]=useState('');
 const [ack,setAck]=useState(false);
 const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
 const [locked,setLocked]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [result,setResult]=useState<Result|null>(null);

 useEffect(()=>{setLocked(false);setRequestId(crypto.randomUUID());setResult(null);setError('');setNotice('');},[customerId]);

 const entries=Number(perPeriod)||0;
 const daySpan=startDate&&endDate&&endDate>=startDate?Math.round((Date.parse(endDate)-Date.parse(startDate))/86400000)+1:0;
 const periods=cadence==='daily'?daySpan:cadence==='weekly'?Math.ceil(daySpan/7):startDate&&endDate?monthDiff(startDate,endDate):0;
 const estimate=cadence==='monthly'?Math.min(periods,120)*entries:Math.min(periods,365)*entries;
 const accepted=startDate&&endDate&&endDate>=startDate&&endDate<=today()&&reason.trim().length>=10&&evidenceRef.trim().length>=3&&ack&&estimate>0&&estimate<=750;

 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy||!accepted)return;
  if(!window.confirm(`Generate about ${estimate} ledger entries for this customer? Each one posts a balanced journal and appears in customer activity.`))return;
  setBusy(true);setError('');setNotice('');
  try{
   const payload={action:'generate-activity',id:requestId,customerId,cadence,perPeriod:Number(perPeriod),startDate,endDate,reason,evidenceRef,seed,currentPassword:password,acknowledged:ack,idempotent:locked};
   const response=await api<Result>('admin','POST',payload);
   setResult(response);setNotice(`${response.count} entries posted. Reference ${response.generationId}.`);
   setLocked(false);setPassword('');setAck(false);setReason('');setEvidenceRef('');setRequestId(crypto.randomUUID());
   await onGenerated();
  }catch(err){
   setError((err instanceof Error?err.message:'History could not be generated.')+' Keep the same request details to retry safely.');
   if(locked)return;
  }finally{setBusy(false);}
 }
 return <details className="admin-activity-generator" open={Boolean(result)||undefined}>
  <summary>Activity generator</summary>
  <p>Create clearly labelled ledger history for QA. Every entry is a balanced double-entry journal against a dedicated clearing account. Nothing here is a deposit, payment, trade or custody record.</p>
  {!generatorEnabled&&<p role="note">The generator is disabled. Migration 051 is installed, but the server requires ADMIN_ACTIVITY_GENERATOR_ENABLED=true.</p>}
  <form onSubmit={submit} aria-label="Generate customer activity">
   <fieldset disabled={busy||!generatorEnabled||Boolean(result)}>
    <label>Cadence<select aria-label="Cadence" value={cadence} disabled={locked} onChange={e=>setCadence(e.target.value)}>{CADENCES.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label>Entries per period<select aria-label="Entries per period" value={perPeriod} disabled={locked} onChange={e=>setPerPeriod(e.target.value)}>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    <label>Start date<input required type="date" max={today()} value={startDate} disabled={locked} onChange={e=>setStartDate(e.target.value)}/></label>
    <label>End date<input required type="date" max={today()} value={endDate} disabled={locked} onChange={e=>setEndDate(e.target.value)}/></label>
    <label>Deterministic seed<input required maxLength={80} value={seed} disabled={locked} onChange={e=>setSeed(e.target.value)} placeholder="Any short string"/></label>
    <label>Reason<textarea required minLength={10} maxLength={500} value={reason} disabled={locked} onChange={e=>setReason(e.target.value)} placeholder="Why this history is being generated (10-500 characters)"/></label>
    <label>Unique evidence reference<input required minLength={3} maxLength={200} value={evidenceRef} disabled={locked} onChange={e=>setEvidenceRef(e.target.value)} placeholder="Ticket or batch reference"/></label>
    <p role="status">Estimated {estimate} entries over {periods} {cadence==='daily'?'day':cadence==='weekly'?'week':'month'}{periods===1?'':'s'} (maximum 750).</p>
    <label className="admin-generator-ack"><input type="checkbox" required checked={ack} disabled={locked} onChange={e=>setAck(e.target.checked)}/>I understand these entries will appear in the customer’s activity.</label>
    <AdminPasswordGate required><label>{superAdmin?'Confirm Super Admin password':'Confirm Admin password'}<PasswordInput required autoComplete="current-password" maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label></AdminPasswordGate>
    <button className="db-btn" disabled={busy||!accepted}>{busy?'Generating…':'Generate history'}</button>
   </fieldset>
  </form>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status" className="flow-success">{notice}</p>}
  {result&&<div className="admin-generator-result"><h4>Generated {result.count} entries</h4><p>{result.notice}</p><ol>{result.entries.slice(0,12).map(entry=><li key={entry.journalId}><span>{new Date(entry.occurredAt).toLocaleString()}</span><strong>{entry.merchant}</strong><em>{entry.direction==='credit'?'+':'-'}{formatLedgerUnits(entry.units,result.decimals)}</em><small>{entry.category}</small></li>)}</ol>{result.entries.length>12&&<p>{result.entries.length-12} more entries are in the customer’s activity.</p>}<button type="button" className="db-btn ghost" onClick={()=>setResult(null)}>Generate another batch</button></div>}
  <h4>Recent generated batches</h4>
  {!generations?.length?<p>No generated history exists for this customer.</p>:<ul className="admin-generator-history">{generations.map(g=><li key={g.id}><strong>{g.journal_count} {g.cadence} entries</strong><small>{g.start_date} → {g.end_date} · {g.credit_count} credits / {g.debit_count} debits · Opening {formatLedgerUnits(g.opening_units,2)} → Closing {formatLedgerUnits(g.closing_units,2)} USD</small><p>{g.reason}</p><small>Evidence: {g.evidence_ref} · {new Date(g.created_at).toLocaleString()}</small></li>)}</ul>}
 </details>;
}

function monthDiff(start:string,end:string){
 const a=new Date(start+'T00:00:00Z'),b=new Date(end+'T00:00:00Z');
 return (b.getUTCFullYear()-a.getUTCFullYear())*12+(b.getUTCMonth()-a.getUTCMonth())+1;
}
