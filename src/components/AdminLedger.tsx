import {useState,type FormEvent} from 'react';
import {api} from '../services/api';
import {formatLedgerUnits} from '../utils/ledger-display';

type Entry={line:number;accountId:string;kind:string;userId:string|null;email:string|null;asset:string;units:string;decimals:number};
type Journal={id:string;created_at:string;reverses:string|null;entries:Entry[];external_references:{source:string;reference:string}[]};
type Page={journals:Journal[];nextCursor:string|null;limit:number};
export default function AdminLedger(){
 const [search,setSearch]=useState(''),[applied,setApplied]=useState(''),[rows,setRows]=useState<Journal[]|null>(null),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[copiedId,setCopiedId]=useState('');
 async function load(term:string,before:string|null=null){
  if(busy)return;setBusy(true);setError('');
  try{const params=new URLSearchParams({view:'ledger',search:term});if(before)params.set('before',before);
   const page=await api<Page>(`admin?${params}`);
   setRows(old=>before?[...(old||[]),...page.journals.filter(j=>!old?.some(item=>item.id===j.id))]:page.journals);setCursor(page.nextCursor);if(!before)setApplied(term);
  }catch(err){setError(err instanceof Error?err.message:'Ledger journals are unavailable.');}finally{setBusy(false);}
 }
 function submit(event:FormEvent){event.preventDefault();void load(search.trim());}
 function exportLoaded(){
  if(!rows?.length)return;
  const file=new Blob([JSON.stringify({journals:rows,search:applied,hasMore:!!cursor,notice:'Loaded ledger records only; not a complete financial statement, settlement confirmation, or proof of reserves.'},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download='invemon-loaded-ledger-journals.json';link.click();URL.revokeObjectURL(url);
 }
 return <section className="funding-card" aria-label="Ledger journals"><h2>Recorded ledger journals</h2><p>Read-only accounting entries from the existing ledger. Search by the exact Invemon ledger ID shown in a customer’s activity details to trace the same journal here. Signed units are accounting signs: a customer-liability credit is negative. A journal is not proof of external settlement, custody or reserves. This is not a customer statement.</p>
 <form className="admin-queue-filters" onSubmit={submit}><label>Search ledger<input type="search" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Ledger ID, email, customer, account or asset"/></label><button className="db-btn" disabled={busy}>Search ledger</button></form>
 {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Loading ledger journals…</p>}{rows===null?<p>Search or leave the field blank to browse recorded journals.</p>:rows.length===0?<p>No journals match this search.</p>:<><p>Showing {rows.length} journals{cursor?'; older records are available':''}. Each journal includes all of its recorded entries.</p><button type="button" className="db-btn" disabled={busy} onClick={exportLoaded}>Export loaded ledger records</button><ul className="admin-queue">{rows.map(j=><li key={j.id}><div><div className="admin-ledger-journal-heading"><strong>Ledger ID {j.id}</strong><button type="button" className="db-btn ghost" onClick={async()=>{try{await navigator.clipboard.writeText(j.id);setCopiedId(j.id);}catch{setCopiedId('');}}}>{copiedId===j.id?'Copied':'Copy ID'}</button></div><small>{new Date(j.created_at).toLocaleString()}{j.reverses&&<> · Reverses {j.reverses}</>}</small><div className="admin-table-scroll"><table><thead><tr><th>Account</th><th>Type / customer</th><th>Asset</th><th>Signed amount</th></tr></thead><tbody>{j.entries.map(e=><tr key={e.line}><td>{e.accountId}</td><td>{e.kind}{e.email&&<small>{e.email} · {e.userId}</small>}</td><td>{e.asset}</td><td>{formatLedgerUnits(e.units,e.decimals)}</td></tr>)}</tbody></table></div>{j.external_references?.length>0&&<div className="admin-ledger-external-refs"><strong>Linked reconciliation references</strong>{j.external_references.map((ref,i)=><div key={`${ref.source}-${i}`}><span>{ref.source}</span><code>{ref.reference}</code><button type="button" className="db-btn ghost" onClick={async()=>{try{await navigator.clipboard.writeText(ref.reference);setCopiedId(ref.reference);}catch{setCopiedId('');}}}>{copiedId===ref.reference?'Copied':'Copy reference'}</button></div>)}</div>}</div></li>)}</ul>{cursor&&<button type="button" className="db-btn" disabled={busy} onClick={()=>void load(applied,cursor)}>Load older journals</button>}</>}
 </section>;
}
