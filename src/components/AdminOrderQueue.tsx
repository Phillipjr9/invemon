import AdminStatus from './AdminStatus';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../services/api';
import {formatLedgerUnits} from '../utils/ledger-display';
type Order={id:string;created_at:string;email:string;operation:string;provider:string;source_asset:string;source_units:string;fee_units:string;decimals:number;target_symbol:string;claimed_at:string|null;state:string;funds_state:string};
export default function AdminOrderQueue(){
 const [orders,setOrders]=useState<Order[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[onlyExceptions,setOnlyExceptions]=useState(false);
 const [search,setSearch]=useState(''),[applied,setApplied]=useState(''),[cursor,setCursor]=useState<string|null>(null);
 const generation=useRef(0);
 const load=useCallback(async(term:string,before:string|null=null)=>{const request=++generation.current;setBusy(true);setError('');if(!before){setOrders(null);setCursor(null);}try{
  const params=new URLSearchParams({view:'orders',search:term});if(before)params.set('before',before);
  const r=await api<{orders:Order[];nextCursor?:string|null}>(`admin?${params}`);
  if(request!==generation.current)return;
  setOrders(old=>before?[...(old||[]),...r.orders.filter(item=>!old?.some(row=>row.id===item.id))]:r.orders);setCursor(r.nextCursor||null);if(!before)setApplied(term);
 }catch(e){if(request===generation.current)setError(e instanceof Error?e.message:'Order queue unavailable.');}finally{if(request===generation.current)setBusy(false);}},[]);
 useEffect(()=>{void load('');return()=>{generation.current++;};},[load]);
 const visible=orders?.filter(o=>!onlyExceptions||['uncertain','dispatch_pending','quote_expired'].includes(o.state));
 return <section className="funding-card" aria-label="Execution recovery queue"><div className="funding-row"><h2>Execution recovery</h2><button className="db-btn" disabled={busy} onClick={()=>void load(applied)}>Refresh execution queue</button></div><p>Search authorized orders in pages of 100. Dispatch-pending and uncertain results retain their holds. Submitted means acknowledged—not filled. An expired, undispatched quote may still have reserved funds until the customer cancels.</p>
 <form className="admin-queue-filters" onSubmit={e=>{e.preventDefault();void load(search.trim());}}><label>Search orders<input type="search" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Email, order, symbol or provider"/></label><button className="db-btn" disabled={busy}>Search orders</button></form>
 <label><input type="checkbox" checked={onlyExceptions} onChange={e=>setOnlyExceptions(e.target.checked)}/> Show only exceptions in loaded records</label>{error&&<p role="alert">{error}</p>}{orders===null?<p role="status">{busy?'Loading execution queue…':'Queue unavailable. Refresh to retry.'}</p>:!visible?.length?<p>No {onlyExceptions?'execution exceptions':'orders'} in loaded records.</p>:<ul className="admin-queue">{visible.map(o=><li key={o.id}><div><strong>{o.email}</strong><p>{o.operation} · {o.target_symbol}</p><p>State: <AdminStatus value={o.state}/> · Funds: <AdminStatus value={o.funds_state}/></p><p>Quoted source {formatLedgerUnits(o.source_units,o.decimals)} {o.source_asset} + fee {formatLedgerUnits(o.fee_units,o.decimals)}</p><small>Provider: {o.provider}<br/>Order: {o.id}<br/>Created: {new Date(o.created_at).toLocaleString()}{o.claimed_at&&<> · Dispatch intent: {new Date(o.claimed_at).toLocaleString()}</>}</small></div></li>)}</ul>}{cursor&&<button className="db-btn" disabled={busy} onClick={()=>void load(applied,cursor)}>Load older orders</button>}<p>No manual fill, force-release or resubmit control is provided. Recovery uses an approved server adapter lookup; a missing provider result is not proof that no order was sent.</p></section>;
}
