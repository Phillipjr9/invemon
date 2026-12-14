import {useEffect,useMemo,useRef,useState} from 'react';
import {applyPaperTrade,formatPaperCash,formatPaperQuantity,hasStoredPaperAccount,readPaperAccount,resetPaperAccount,writePaperAccount,type PaperAccount,type PaperInstrument} from '../services/paper-trading';
import {api} from '../services/api';
import {getPaperMarketHistory,getPaperMarketQuote,type PaperHistoryPoint,type PaperMarketType} from '../services/paper-market-quotes';
import './paper-trading.css';

type Props={accountId:string;instrument:PaperInstrument|null;onClearInstrument:()=>void};
type Quote={price:number;observedAt:string|null;source:string;marketOpen?:boolean};
export default function PaperTradingWorkspace({accountId,instrument,onClearInstrument}:Props){
 const [account,setAccount]=useState<PaperAccount>(()=>{try{return readPaperAccount(window.localStorage,accountId);}catch{return readPaperAccount({getItem:()=>null,setItem:()=>{}},accountId);}});
 const [quote,setQuote]=useState<Quote|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[quantity,setQuantity]=useState('1'),[side,setSide]=useState<'buy'|'sell'>('buy'),[refresh,setRefresh]=useState(0),[notice,setNotice]=useState('');
 const [cloudReady,setCloudReady]=useState(false),[cloudError,setCloudError]=useState(''),[saving,setSaving]=useState(false),[cloudLoad,setCloudLoad]=useState(0);
 const [history,setHistory]=useState<PaperHistoryPoint[]>([]),[historyLoading,setHistoryLoading]=useState(false),[historyError,setHistoryError]=useState('');
 const marketType:PaperMarketType=instrument?.kind==='crypto'?'crypto':instrument?.kind==='forex'?'forex':'equity';
 const cloudRevision=useRef(0),historyController=useRef<AbortController|null>(null);
 const ticketRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(instrument)ticketRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'});},[instrument?.kind,instrument?.symbol]);
 useEffect(()=>{
  let active=true;setCloudReady(false);setCloudError('');cloudRevision.current=0;
  let local=readPaperAccount({getItem:()=>null,setItem:()=>{}},accountId),hadLocal=false;
  try{hadLocal=hasStoredPaperAccount(window.localStorage,accountId);local=readPaperAccount(window.localStorage,accountId);}catch{}
  const adopt=(row:{revision:number;account:PaperAccount})=>{if(!active)return;cloudRevision.current=row.revision;setAccount(row.account);try{writePaperAccount(window.localStorage,accountId,row.account);}catch{}setCloudReady(true);setCloudError('');};
  (async()=>{
   try{
    const result=await api<{paperAccount:{revision:number;account:PaperAccount}|null}>('paper-account');
    if(result.paperAccount){adopt(result.paperAccount);return;}
    const initial=hadLocal?local:readPaperAccount({getItem:()=>null,setItem:()=>{}},accountId);
    try{const created=await api<{paperAccount:{revision:number;account:PaperAccount}}>('paper-account','PUT',{revision:0,account:initial});adopt(created.paperAccount);}
    catch{const raced=await api<{paperAccount:{revision:number;account:PaperAccount}|null}>('paper-account');if(raced.paperAccount)adopt(raced.paperAccount);else throw new Error('Could not initialize your cloud paper account.');}
   }catch(e){if(active)setCloudError(e instanceof Error?e.message:'Cloud paper account is unavailable.');}
  })();
  return()=>{active=false;};
 },[accountId,cloudLoad]);
 useEffect(()=>{
  if(!instrument){setQuote(null);setHistory([]);setError('');setHistoryError('');return;}
  const controller=new AbortController();setLoading(true);setError('');setQuote(null);setHistory([]);setHistoryError('');setHistoryLoading(false);setQuantity('1');setSide('buy');setNotice('');
  const request=getPaperMarketQuote(instrument.symbol,controller.signal,marketType).then(value=>({price:value.price,observedAt:value.observedAt,source:value.source,marketOpen:value.marketOpen}));
  request.then(value=>{if(value.price===null||!Number.isFinite(value.price)||value.price<=0)throw new Error('A current market reference price is unavailable.');setQuote(value as Quote);}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'A reference quote is unavailable.');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>{controller.abort();historyController.current?.abort();historyController.current=null;};
 },[instrument?.id,instrument?.symbol,instrument?.kind,refresh]);
 const qty=Number(quantity),notional=quote&&Number.isFinite(qty)&&qty>0?(instrument?.kind==='forex'&&instrument.symbol.toUpperCase().startsWith('USD/')?qty:qty*quote.price):null;
 const [quoteCheckAt,setQuoteCheckAt]=useState(()=>Date.now());
 useEffect(()=>{if(!quote)return;const timer=window.setInterval(()=>setQuoteCheckAt(Date.now()),15_000);return()=>window.clearInterval(timer);},[quote]);
 const quoteTime=quote?.observedAt?Date.parse(quote.observedAt):NaN,quoteMaxAge=quote?.marketOpen===false?7*24*60*60_000:5*60_000,quoteStale=!quote||!Number.isFinite(quoteTime)||quoteTime>quoteCheckAt+60_000||quoteCheckAt-quoteTime>quoteMaxAge;
 const positionKey=instrument?`${instrument.kind}:${instrument.symbol.toUpperCase()}`:'';
 const position=instrument?account.positions[positionKey]:undefined;
 const loadHistory=async()=>{
  if(!instrument||historyLoading)return;historyController.current?.abort();const controller=new AbortController();historyController.current=controller;setHistoryLoading(true);setHistoryError('');
  try{const result=await getPaperMarketHistory(instrument.symbol,marketType,controller.signal);if(!controller.signal.aborted)setHistory(result.points);}
  catch(e){if(!controller.signal.aborted)setHistoryError(e instanceof Error?e.message:'Historical data is unavailable.');}
  finally{if(!controller.signal.aborted)setHistoryLoading(false);}
 };
 const saveCloud=async(next:PaperAccount)=>{
  const result=await api<{paperAccount:{revision:number;account:PaperAccount}}>('paper-account','PUT',{revision:cloudRevision.current,account:next});
  cloudRevision.current=result.paperAccount.revision;
  try{writePaperAccount(window.localStorage,accountId,result.paperAccount.account);}catch{}
  return result.paperAccount.account;
 };
 const submit=async()=>{
  if(!instrument||!quote||!cloudReady||saving)return;
  setSaving(true);
  try{const next=applyPaperTrade(window.localStorage,accountId,instrument,side,qty,quote.price);const saved=await saveCloud(next);setAccount(saved);setNotice(`${side==='buy'?'Paper buy':'Paper sell'} saved to your cloud paper account. No real order was sent.`);setError('');setCloudError('');}
  catch(e){try{writePaperAccount(window.localStorage,accountId,account);}catch{}setError(e instanceof Error?e.message:'Could not save this paper trade to your cloud account.');}
  finally{setSaving(false);}
 };
 const reset=async()=>{if(!cloudReady||saving||!window.confirm('Reset your cloud paper account to $10,000 simulated cash and remove all simulated positions and history across devices?'))return;setSaving(true);try{const next=resetPaperAccount(window.localStorage,accountId),saved=await saveCloud(next);setAccount(saved);setNotice('Cloud paper account reset to simulated starting cash.');setError('');}catch(e){try{writePaperAccount(window.localStorage,accountId,account);}catch{}setError(e instanceof Error?e.message:'Could not reset your cloud paper account.');}finally{setSaving(false);}};
 const trades=useMemo(()=>account.trades.slice(0,8),[account.trades]);
 return <section className="paper-workspace db-card" aria-label="Paper trading workspace">
  <div className="paper-top"><div><span className="paper-badge">PAPER TRADING · SIMULATED</span><h2>Practice with market prices</h2><p>These fictional funds and simulated fills are separate from your real account. Orders are not sent to a broker or exchange. Data and fills are for practice only.</p></div><button type="button" className="db-btn ghost" onClick={reset} disabled={!cloudReady||saving}>Reset paper account</button></div>
  <div className="paper-summary"><div><span>SIMULATED BUYING POWER</span><strong>{formatPaperCash(account.cashCents)}</strong></div><div><span>SIMULATED STARTING CASH</span><strong>{formatPaperCash(account.startingCashCents)}</strong></div><div><span>OPEN PAPER POSITIONS</span><strong>{Object.keys(account.positions).length}</strong></div></div>
  <p className="paper-device-note">Paper balances and history are stored in your signed-in account’s cloud paper account and cached on this device. They remain simulated and never affect your portfolio, ledger, withdrawals, or real buying power. {!cloudReady&&!cloudError?'Connecting to your cloud paper account…':cloudReady?'Cloud account synced.':''}</p>{cloudError&&<p className="paper-error" role="alert">Cloud paper account unavailable: {cloudError} <button type="button" onClick={()=>setCloudLoad(v=>v+1)}>Retry cloud sync</button></p>}
  {instrument&&<div ref={ticketRef} className="paper-ticket" aria-label="Paper order ticket"><div className="paper-ticket-head"><div><span className="paper-badge">SIMULATED ORDER</span><h3>{instrument.name} <small>{instrument.symbol}</small></h3></div><button className="db-btn ghost" onClick={onClearInstrument}>Close ticket</button></div>
   {loading?<p role="status">Loading a reference market price…</p>:error&&!quote?<div className="paper-error" role="alert">{error} <button type="button" onClick={()=>setRefresh(v=>v+1)}>Retry quote</button></div>:quote&&<>
    <div className="paper-quote"><strong>${quote.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8})}</strong><span>Reference price · {quote.source} · {quote.observedAt?new Date(quote.observedAt).toLocaleString():'provider timestamp unavailable'}</span>{quote.marketOpen===false&&<small>Market is closed; the provider’s latest reported price is used as the simulation reference.</small>}{quoteStale&&<small role="status">This reference quote is stale, future-dated, or missing a timestamp. Refresh before paper trading.</small>}</div>
    <div className="paper-ticket-controls"><label>Order side<select value={side} onChange={e=>setSide(e.target.value as 'buy'|'sell')}><option value="buy">Paper buy</option><option value="sell">Paper sell</option></select></label><label>Quantity<input type="number" min="0.000001" step="0.000001" value={quantity} onChange={e=>setQuantity(e.target.value)} inputMode="decimal"/></label><div className="paper-notional"><span>SIMULATED ORDER VALUE</span><strong>{notional===null?'—':formatPaperCash(Math.round(notional*100))}</strong></div></div>
    {side==='sell'&&<p className="paper-device-note">Available simulated quantity: {formatPaperQuantity(position?.quantityMicros||0)} {instrument.symbol}</p>}
    {error&&<p className="paper-error" role="alert">{error}</p>}{notice&&<p role="status" className="paper-notice">{notice}</p>}
    <button type="button" className="db-btn ghost" onClick={()=>setRefresh(v=>v+1)} disabled={loading}>Refresh reference quote</button><button type="button" className="db-btn paper-submit" onClick={submit} disabled={!cloudReady||saving||!Number.isFinite(qty)||qty<=0||quoteStale}>{saving?'Saving paper order…':side==='buy'?'Simulate paper buy':'Simulate paper sell'}</button>
    <div className="paper-history"><button type="button" className="db-btn ghost" onClick={loadHistory} disabled={historyLoading}>{historyLoading?'Loading history…':'Load 30 daily reference closes'}</button>{historyError&&<p className="paper-error" role="alert">{historyError}</p>}{history.length>0&&<details><summary>Historical data · Twelve Data · daily close (reference only)</summary><ol>{history.map(point=><li key={point.observedAt}><time>{new Date(point.observedAt).toLocaleDateString()}</time><strong>${point.close.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8})}</strong></li>)}</ol></details>}</div>
    <p className="paper-disclaimer">No execution, settlement, fees, or cash movement occurs. A reference quote is not an executable price. Fractional quantities are supported for simulation.</p>
   </>}
  </div>}
  <div className="paper-lower"><section><h3>Paper positions</h3>{Object.keys(account.positions).length?<ul className="paper-position-list">{Object.values(account.positions).map(p=><li key={`${p.instrument.kind}:${p.instrument.symbol}`}><span><strong>{p.instrument.symbol}</strong><small>{p.instrument.name}</small></span><span>{formatPaperQuantity(p.quantityMicros)} units</span><span>Cost basis {formatPaperCash(p.costBasisCents)}</span></li>)}</ul>:<p>No paper positions yet. Select a market and choose “Paper trade” to start.</p>}</section>
   <section><h3>Recent paper activity</h3>{trades.length?<ol className="paper-trade-list">{trades.map(t=><li key={t.id}><span className={`paper-side ${t.side}`}>{t.side.toUpperCase()}</span><strong>{t.instrument.symbol}</strong><span>{formatPaperQuantity(t.quantityMicros)} @ ${t.price.toLocaleString('en-US',{maximumFractionDigits:8})}</span><span>{formatPaperCash(t.notionalCents)}</span><time>{new Date(t.executedAt).toLocaleString()}</time></li>)}</ol>:<p>No simulated orders yet.</p>}</section></div>
 </section>;
}
