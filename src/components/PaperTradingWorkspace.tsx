import {useEffect,useMemo,useRef,useState} from 'react';
import {applyPaperTrade,formatPaperCash,formatPaperQuantity,readPaperAccount,resetPaperAccount,type PaperAccount,type PaperInstrument} from '../services/paper-trading';
import {getCryptoQuote} from '../services/crypto';
import {getPaperMarketQuote,type PaperMarketQuote} from '../services/paper-market-quotes';
import './paper-trading.css';

type Props={accountId:string;instrument:PaperInstrument|null;onClearInstrument:()=>void};
type Quote={price:number;observedAt:string|null;source:string;marketOpen?:boolean};
export default function PaperTradingWorkspace({accountId,instrument,onClearInstrument}:Props){
 const [account,setAccount]=useState<PaperAccount>(()=>{try{return readPaperAccount(window.localStorage,accountId);}catch{return readPaperAccount({getItem:()=>null,setItem:()=>{}},accountId);}});
 const [quote,setQuote]=useState<Quote|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[quantity,setQuantity]=useState('1'),[side,setSide]=useState<'buy'|'sell'>('buy'),[refresh,setRefresh]=useState(0),[notice,setNotice]=useState('');
 const ticketRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(instrument)ticketRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'});},[instrument?.kind,instrument?.symbol]);
 useEffect(()=>{try{setAccount(readPaperAccount(window.localStorage,accountId));}catch{setError('Paper-trading history is unavailable in this browser.');}},[accountId]);
 useEffect(()=>{
  if(!instrument){setQuote(null);setError('');return;}
  const controller=new AbortController();setLoading(true);setError('');setQuote(null);setQuantity('1');setSide('buy');setNotice('');
  const request=instrument.kind==='crypto'&&instrument.id?getCryptoQuote(instrument.id,controller.signal).then(value=>({price:value.price,observedAt:value.updatedAt,source:'CoinPaprika'})):getPaperMarketQuote(instrument.symbol,controller.signal).then(value=>({price:value.price,observedAt:value.observedAt,source:value.source,marketOpen:value.marketOpen}));
  request.then(value=>{if(value.price===null||!Number.isFinite(value.price)||value.price<=0)throw new Error('A current market reference price is unavailable.');setQuote(value as Quote);}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'A reference quote is unavailable.');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[instrument?.id,instrument?.symbol,instrument?.kind,refresh]);
 const qty=Number(quantity),notional=quote&&Number.isFinite(qty)&&qty>0?qty*quote.price:null;
 const [quoteCheckAt,setQuoteCheckAt]=useState(()=>Date.now());
 useEffect(()=>{if(!quote)return;const timer=window.setInterval(()=>setQuoteCheckAt(Date.now()),15_000);return()=>window.clearInterval(timer);},[quote]);
 const quoteTime=quote?.observedAt?Date.parse(quote.observedAt):NaN,quoteMaxAge=quote?.marketOpen===false?7*24*60*60_000:5*60_000,quoteStale=!quote||!Number.isFinite(quoteTime)||quoteTime>quoteCheckAt+60_000||quoteCheckAt-quoteTime>quoteMaxAge;
 const positionKey=instrument?`${instrument.kind}:${instrument.symbol.toUpperCase()}`:'';
 const position=instrument?account.positions[positionKey]:undefined;
 const submit=()=>{
  if(!instrument||!quote)return;
  try{const next=applyPaperTrade(window.localStorage,accountId,instrument,side,qty,quote.price);setAccount(next);setNotice(`${side==='buy'?'Paper buy':'Paper sell'} recorded. No real order was sent.`);setError('');}
  catch(e){setError(e instanceof Error?e.message:'Could not record this paper trade.');}
 };
 const reset=()=>{if(!window.confirm('Reset this device’s paper account to $10,000 simulated cash and remove its paper positions and history?'))return;try{setAccount(resetPaperAccount(window.localStorage,accountId));setNotice('Paper account reset to simulated starting cash.');setError('');}catch{setError('Could not reset this browser’s paper account.');}};
 const trades=useMemo(()=>account.trades.slice(0,8),[account.trades]);
 return <section className="paper-workspace db-card" aria-label="Paper trading workspace">
  <div className="paper-top"><div><span className="paper-badge">PAPER TRADING · SIMULATED</span><h2>Practice with market prices</h2><p>These fictional funds and simulated fills are separate from your real account. Orders are not sent to a broker or exchange. Data and fills are for practice only.</p></div><button type="button" className="db-btn ghost" onClick={reset}>Reset paper account</button></div>
  <div className="paper-summary"><div><span>SIMULATED BUYING POWER</span><strong>{formatPaperCash(account.cashCents)}</strong></div><div><span>SIMULATED STARTING CASH</span><strong>{formatPaperCash(account.startingCashCents)}</strong></div><div><span>OPEN PAPER POSITIONS</span><strong>{Object.keys(account.positions).length}</strong></div></div>
  <p className="paper-device-note">Paper balances and order history are saved only in this browser on this device. They do not affect your portfolio, ledger, withdrawals, or real buying power.</p>
  {instrument&&<div ref={ticketRef} className="paper-ticket" aria-label="Paper order ticket"><div className="paper-ticket-head"><div><span className="paper-badge">SIMULATED ORDER</span><h3>{instrument.name} <small>{instrument.symbol}</small></h3></div><button className="db-btn ghost" onClick={onClearInstrument}>Close ticket</button></div>
   {loading?<p role="status">Loading a reference market price…</p>:error&&!quote?<div className="paper-error" role="alert">{error} <button type="button" onClick={()=>setRefresh(v=>v+1)}>Retry quote</button></div>:quote&&<>
    <div className="paper-quote"><strong>${quote.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8})}</strong><span>Reference price · {quote.source} · {quote.observedAt?new Date(quote.observedAt).toLocaleString():'provider timestamp unavailable'}</span>{quote.marketOpen===false&&<small>Market is closed; the provider’s latest reported price is used as the simulation reference.</small>}{quoteStale&&<small role="status">This reference quote is stale, future-dated, or missing a timestamp. Refresh before paper trading.</small>}</div>
    <div className="paper-ticket-controls"><label>Order side<select value={side} onChange={e=>setSide(e.target.value as 'buy'|'sell')}><option value="buy">Paper buy</option><option value="sell">Paper sell</option></select></label><label>Quantity<input type="number" min="0.000001" step="0.000001" value={quantity} onChange={e=>setQuantity(e.target.value)} inputMode="decimal"/></label><div className="paper-notional"><span>SIMULATED ORDER VALUE</span><strong>{notional===null?'—':formatPaperCash(Math.round(notional*100))}</strong></div></div>
    {side==='sell'&&<p className="paper-device-note">Available simulated quantity: {formatPaperQuantity(position?.quantityMicros||0)} {instrument.symbol}</p>}
    {error&&<p className="paper-error" role="alert">{error}</p>}{notice&&<p role="status" className="paper-notice">{notice}</p>}
    <button type="button" className="db-btn ghost" onClick={()=>setRefresh(v=>v+1)} disabled={loading}>Refresh reference quote</button><button type="button" className="db-btn paper-submit" onClick={submit} disabled={!Number.isFinite(qty)||qty<=0||quoteStale}>{side==='buy'?'Simulate paper buy':'Simulate paper sell'}</button>
    <p className="paper-disclaimer">No execution, settlement, fees, or cash movement occurs. A reference quote is not an executable price. Fractional quantities are supported for simulation.</p>
   </>}
  </div>}
  <div className="paper-lower"><section><h3>Paper positions</h3>{Object.keys(account.positions).length?<ul className="paper-position-list">{Object.values(account.positions).map(p=><li key={`${p.instrument.kind}:${p.instrument.symbol}`}><span><strong>{p.instrument.symbol}</strong><small>{p.instrument.name}</small></span><span>{formatPaperQuantity(p.quantityMicros)} units</span><span>Cost basis {formatPaperCash(p.costBasisCents)}</span></li>)}</ul>:<p>No paper positions yet. Select a market and choose “Paper trade” to start.</p>}</section>
   <section><h3>Recent paper activity</h3>{trades.length?<ol className="paper-trade-list">{trades.map(t=><li key={t.id}><span className={`paper-side ${t.side}`}>{t.side.toUpperCase()}</span><strong>{t.instrument.symbol}</strong><span>{formatPaperQuantity(t.quantityMicros)} @ ${t.price.toLocaleString('en-US',{maximumFractionDigits:8})}</span><span>{formatPaperCash(t.notionalCents)}</span><time>{new Date(t.executedAt).toLocaleString()}</time></li>)}</ol>:<p>No simulated orders yet.</p>}</section></div>
 </section>;
}
