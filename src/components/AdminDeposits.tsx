import AdminStatus from './AdminStatus';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../services/api';
type Deposit={id:string;user_id:string;amount_usd:string;status:string;provider_id:string|null;provider_payment_id:string|null;provider_status:string|null;reconciliation_status:string;credited_journal_id:string|null;created_at:string;callback_count:number;attention:string};
export default function AdminDeposits({active=true}:{active?:boolean}){
 const [rows,setRows]=useState<Deposit[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [search,setSearch]=useState(''),[applied,setApplied]=useState(''),[cursor,setCursor]=useState<string|null>(null);
 const generation=useRef(0);
 const load=useCallback(async(term:string,before:string|null=null)=>{
  const request=++generation.current;setBusy(true);setError('');if(!before){setRows(null);setCursor(null);}
  try{
   const params=new URLSearchParams({view:'deposits',search:term});if(before)params.set('before',before);
   const r=await api<{deposits:Deposit[];nextCursor?:string|null}>(`admin?${params}`);
   if(request!==generation.current)return;
   setRows(old=>before?[...(old||[]),...r.deposits.filter(item=>!old?.some(row=>row.id===item.id))]:r.deposits);
   setCursor(r.nextCursor||null);if(!before)setApplied(term);
  }catch(e){if(request===generation.current)setError(e instanceof Error?e.message:'Unable to load deposit records.');}finally{if(request===generation.current)setBusy(false);}
 },[]);
 useEffect(()=>{if(active){setSearch('');void load('');}return()=>{generation.current++;};},[active,load]);
 return <section className="funding-card"><h2>Deposit reconciliation monitor</h2><p>Search authorized production requests in pages of 100. Read-only: no retries, credits or refunds are initiated here. A provider status or redirect alone is not proof of a ledger credit.</p>
 <form className="admin-queue-filters" onSubmit={e=>{e.preventDefault();void load(search.trim());}}><label>Search deposits<input type="search" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Email, account, request or provider reference"/></label><button className="db-btn" disabled={busy}>Search deposits</button></form>
 <button className="db-btn" disabled={busy} onClick={()=>void load(applied)}>{busy?'Loading deposits…':'Refresh deposit records'}</button>{error&&<p role="alert">{error}</p>}{busy&&<p role="status">Loading deposit records…</p>}{rows&&(!rows.length?<p>No production deposit requests match this search.</p>:<ul className="admin-queue">{rows.map(row=><li key={row.id}><div><strong>${row.amount_usd} USD · <AdminStatus value={row.attention}/></strong><p>Request: {row.id}<br/>Customer: {row.user_id}<br/>Request status: <AdminStatus value={row.status}/> · Provider: <AdminStatus value={row.provider_status} fallback="No status received"/><br/>Reconciliation: <AdminStatus value={row.reconciliation_status}/><br/>Callbacks: {row.callback_count}<br/>Invoice: {row.provider_id||'Not recorded'} · Payment: {row.provider_payment_id||'Not recorded'}<br/>Ledger journal: {row.credited_journal_id||'No credit recorded'}</p><small>{new Date(row.created_at).toLocaleString()}</small></div></li>)}</ul>)}{cursor&&<button className="db-btn" disabled={busy} onClick={()=>void load(applied,cursor)}>Load older deposits</button>}</section>;
}
