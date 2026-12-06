import AdminPasswordGate from './AdminPasswordGate';
import {useState} from 'react';
import {api} from '../services/api';
import PasswordInput from './PasswordInput';

type Props={id:string;sent:boolean;completed:boolean;failureReason:string|null;refunded:boolean;preparedBy:string|null;actorId:string;enabled:boolean;onRecorded:()=>Promise<void>};
export default function AdminWithdrawalOutcome({id,sent,completed,failureReason,refunded,preparedBy,actorId,enabled,onRecorded}:Props){
 const [operation,setOperation]=useState(sent&&!completed?'record-completed':'record-failed'),[reason,setReason]=useState(''),[evidence,setEvidence]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const current=failureReason?'record-refund':operation;
 const unsent=!sent;
 const message=current==='record-refund'?'Confirm the FULL amount has actually returned to the original business account. This reverses the recorded debit and restores the customer balance. Do not proceed if return is uncertain.':current==='record-completed'?'Confirm the external transfer is completed according to the evidence you reviewed. Invemon cannot independently verify it.':'Confirm this withdrawal failed. '+(unsent?'Confirm no transfer was sent, and the status is not uncertain. The hold will be released.':'Funds will remain unavailable until their full return is independently checked and recorded.');
 async function submit(e:React.FormEvent){
  e.preventDefault();if(!window.confirm(message))return;setBusy(true);setError('');
  try{await api('admin','POST',{action:'manual-withdrawal-payout',operation:current,id,currentPassword:password,confirm:true,reason,evidenceReference:evidence,unsent});await onRecorded();}
  catch(err){setError((err instanceof Error?err.message:'Unable to record outcome.')+' Check the withdrawal status before retrying.');}finally{setPassword('');setBusy(false);}
 }
 if(refunded)return <section className="flow-panel"><h3>Withdrawal returned</h3><p>The amount was restored to the balance. Reason: {failureReason}</p></section>;
 if(!preparedBy)return null;
 return <section className="flow-panel" aria-label="Withdrawal outcome"><h3>Withdrawal outcome</h3>
  <p>These actions record an operator’s review of external evidence; Invemon does not independently verify the bank or blockchain. Use only customer-safe reasons. Never include account numbers, wallet addresses, internal notes or private information.</p>
  {!enabled&&<p>Outcome recording is disabled.</p>}{error&&<p role="alert">{error}</p>}
  {failureReason&&<p>Recorded reason: {failureReason}. The customer balance has not yet been restored. Only record a return after the full amount has actually arrived back in the correct business account.</p>}
  {completed&&!failureReason&&<p>Completion was recorded. If the transfer is later returned or reported unsuccessful, record the failure separately.</p>}
  <form onSubmit={e=>void submit(e)}>
   {!failureReason&&sent&&<label>Outcome<select value={operation} onChange={e=>setOperation(e.target.value)}>{!completed&&<option value="record-completed">Record completion</option>}<option value="record-failed">Report unsuccessful transfer</option></select></label>}
   {!failureReason&&!sent&&<p>Only the assigned operator may report an unsent failure. Do not use this if the transfer might have been sent.</p>}
   {current==='record-failed'&&<label>Reason visible to customer<input required minLength={4} maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
   {(current!=='record-failed'||unsent)&&<label>{current==='record-refund'?'External return evidence reference':unsent?'Evidence that no transfer was sent':'Completion evidence reference'}<input required minLength={4} maxLength={200} autoComplete="off" value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>}
   <p>{message}</p><AdminPasswordGate required><label>Current password<PasswordInput required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label></AdminPasswordGate>
   <button className="db-btn" disabled={busy||!enabled||(!sent&&preparedBy!==actorId)}>{current==='record-refund'?'Record return and restore balance':current==='record-completed'?'Record completion':'Record unsuccessful withdrawal'}</button>
  </form>
 </section>;
}
