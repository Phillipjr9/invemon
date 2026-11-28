import {useEffect,useState} from 'react';
import {api} from '../services/api';
type Portfolio={id:string;label:string;strategy:string;status:string};
export default function InvestmentPortfolios(){
 const [rows,setRows]=useState<Portfolio[]|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{let active=true;setRows(null);setError('');void api<{portfolios:Portfolio[]}>('balances?view=portfolios').then(r=>{if(!Array.isArray(r.portfolios))throw new Error('Investment portfolio records are unavailable.');if(active)setRows(r.portfolios);}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Unable to load portfolios.');});return()=>{active=false;};},[revision]);
 return <section className="db-card ledger-records" aria-label="Investment portfolio records"><div className="db-card-head"><h2>Investment portfolios</h2><button className="db-btn" onClick={()=>setRevision(v=>v+1)}>Refresh portfolio records</button></div><p>Portfolio records organize your investment plans. Opening a record does not invest funds, place trades or create returns. Recorded ledger balances below are separate.</p>{error?<p role="alert">{error}</p>:rows===null?<p role="status">Loading portfolio records…</p>:!rows.length?<p>No investment portfolio records have been opened for your account.</p>:<ul>{rows.map(p=><li key={p.id}><strong>{p.label}</strong> · {p.strategy.replace(/_/g,' ')} · {p.status}</li>)}</ul>}</section>;
}
