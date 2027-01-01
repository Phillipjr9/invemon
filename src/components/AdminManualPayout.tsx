import AdminPasswordGate from './AdminPasswordGate';
import {useState} from 'react';
import {api} from '../services/api';
import PasswordInput from './PasswordInput';

type Destination={kind:'wire'|'ach'|'crypto';asset:string;label:string;masked:string;details:{address?:string;memo?:string;holder?:string;bankName?:string;routing?:string;account?:string;accountType?:string}};
type Demo={contract:string;operator:string;requestId:string;recipient:string;units:string};
type Account={id:string;kind:string;asset:string};
export default function AdminManualPayout({id,preparedBy,actorId,enabled,onRecorded,onPrepared}:{id:string;preparedBy:string|null;actorId:string;enabled:boolean;onRecorded:()=>Promise<void>;onPrepared:()=>void}){
 const [demo,setDemo]=useState<Demo>();
 const [destination,setDestination]=useState<Destination|null>(null),[accounts,setAccounts]=useState<Account[]>([]),[counterpart,setCounterpart]=useState('');
 const [password,setPassword]=useState(''),[reference,setReference]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [checks,setChecks]=useState<string[]>([]);
 const other=Boolean(preparedBy&&preparedBy!==actorId);
 async function prepare(e:React.FormEvent){
  e.preventDefault();if(!window.confirm('This assigns the payout to you and freezes further review or release. If payment is uncertain, do not send it again. Continue?'))return;
  setBusy(true);setError('');try{const result=await api<{destination:Destination;counterparts:Account[];demo?:Demo}>('admin','POST',{action:'manual-withdrawal-payout',operation:'prepare',id,currentPassword:password,confirm:true});setDestination(result.destination);setDemo(result.demo);setAccounts(result.counterparts);setChecks([]);onPrepared();}
  catch(err){setError(err instanceof Error?err.message:'Unable to prepare payout.');}finally{setPassword('');setBusy(false);}
 }
 async function record(e:React.FormEvent){
  e.preventDefault();if(!window.confirm('Confirm you already sent the exact withdrawal to the selected destination outside Invemon. This records a debit and sends a customer notification. This cannot be undone here.'))return;
  setBusy(true);setError('');try{await api('admin','POST',{action:'manual-withdrawal-payout',operation:'record-sent',id,transferReference:reference,counterpartId:counterpart,currentPassword:password,confirm:true});setDestination(null);setReference('');await onRecorded();}
  catch(err){setError((err instanceof Error?err.message:'Could not record payout.')+' Check the request status before retrying; do not send another transfer.');}finally{setPassword('');setBusy(false);}
 }
 return <section className="flow-panel" aria-label="Manual external payout"><h3>Manual external payout</h3>
  <p>Only prepare after approval. This does not send a transfer. Verify the destination, asset, network, amount and source independently. Payout details are sensitive and access is audited.</p>
  <details><summary>Uncertain transfer investigation</summary><ol><li>Stop. Do not send again, release the hold or record a return while the outcome is unknown.</li><li>Check the original bank or wallet and source account for the exact amount, destination and transfer reference. Preserve evidence outside Invemon without exposing secrets.</li><li>Refresh the withdrawal record. If a transfer was already sent but its recording failed, investigate first and retry recording the same evidence; do not initiate another transfer.</li><li>Escalate mismatched amounts, fees, partial returns or mistaken records for an independently reviewed correction. This workflow cannot resolve those cases.</li></ol><p>This guide is not a substitute for verified bank or blockchain evidence.</p></details>
  {!enabled&&<p>Manual payout recording is disabled. Do not send payments using this workflow until operational controls are in place.</p>}
  {other&&<p>This payout is assigned to another operator. Contact operations; do not send it again.</p>}
  {error&&<p role="alert">{error}</p>}
  {!destination?<form onSubmit={e=>void prepare(e)}><AdminPasswordGate required><label>Current password to prepare and reveal destination<PasswordInput required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label></AdminPasswordGate><button className="db-btn" disabled={busy||!enabled||other}>{preparedBy?'Reveal assigned destination':'Prepare payout and reveal destination'}</button><p>Once prepared, review and release are locked. If transfer status is uncertain, stop and investigate before taking any further action.</p></form>:<>
   <h4>Selected destination · {destination.kind.toUpperCase()} · {destination.asset}</h4>
   <p>Confirm these details against the original request before sending. Never disclose them in email.</p>
   {destination.kind==='crypto'?<dl><dt>Wallet address</dt><dd>{destination.details.address}</dd><dt>Memo / tag</dt><dd>{destination.details.memo||'None provided'}</dd></dl>:<dl><dt>Account holder</dt><dd>{destination.details.holder}</dd><dt>Bank</dt><dd>{destination.details.bankName}</dd><dt>Routing number</dt><dd>{destination.details.routing}</dd><dt>Account number</dt><dd>{destination.details.account}</dd><dt>Account type</dt><dd>{destination.details.accountType}</dd></dl>}
   {demo&&<section style={{overflowWrap:'anywhere'}}><h4>iUSD-DEMO · BSC Testnet (97) · No monetary value</h4>
    <p>Use only the approved Remix deployment. Check paid(requestId) before signing. If already paid or uncertain, recover the original hash instead of sending again.</p>
    <dl><dt>Contract</dt><dd>{demo.contract}</dd><dt>Operator wallet</dt><dd>{demo.operator}</dd>
    <dt>payout(requestId, recipient, units) · atomic units, 6 decimals</dt><dd><code>{[demo.requestId,demo.recipient,demo.units].join(',')}</code></dd></dl>
    <p>After 12 confirmations, enter the transaction hash below. Invemon checks the contract, operator, request ID, recipient and amount.</p>
   </section>}
   <button type="button" className="db-btn ghost" onClick={()=>{setDestination(null);setReference('');setPassword('');setChecks([]);}}>Hide destination</button>
   <form onSubmit={e=>void record(e)}><h4>Record transfer already sent</h4><p>Only record after the transfer was sent outside Invemon. This is an operator attestation, not proof of recipient delivery. The chosen business account must be the correct reconciled source for this payout.</p>
    <fieldset><legend>Operator checklist · before recording</legend><p>These acknowledgements are not independent verification and are not stored as evidence.</p>{[
     ['destination','I checked the request amount, chosen destination and applicable bank details or crypto network and memo.'],
     ['source','I checked the correct business source account and reviewed the transfer terms.'],
     ['sent','The transfer was already sent; its outcome is not uncertain and I have checked for duplicates.']
    ].map(([key,label])=><label key={key}><input type="checkbox" required checked={checks.includes(key)} onChange={e=>{const checked=e.target.checked;setChecks(old=>checked?[...old,key]:old.filter(v=>v!==key));}}/>{label}</label>)}</fieldset>
    <label>{demo?"BSC Testnet transaction hash":"External transfer reference"}<input pattern={demo?"0x[0-9a-fA-F]{64}":undefined} required minLength={4} maxLength={200} autoComplete="off" value={reference} onChange={e=>setReference(e.target.value)}/></label>
    <label>Matching business custody or clearing account<select required value={counterpart} onChange={e=>setCounterpart(e.target.value)}><option value="">Choose the correct account</option>{accounts.map(account=><option key={account.id} value={account.id}>{account.kind} · {account.asset} · {account.id}</option>)}</select></label>{!accounts.length&&<p>No matching business account is configured. Do not send a payment using this workflow.</p>}
    <AdminPasswordGate required><label>Current password<PasswordInput required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label></AdminPasswordGate><button className="db-btn" disabled={busy||!enabled||!accounts.length||checks.length!==3}>{demo?"Verify and record testnet transfer":"Record transfer as sent"}</button>
   </form></>}
 </section>;
}
