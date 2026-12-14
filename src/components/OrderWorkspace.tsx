import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {api} from '../services/api';
import {getCryptoCatalog} from '../services/crypto';
import {formatLedgerUnits} from '../utils/ledger-display';
import AssetLogo from './AssetLogo';
import './order-workspace.css';

type Account={asset:string;available_units:string;decimals:number};
type Asset={code:string;decimals:number;name?:string;symbol?:string;active?:boolean;id?:string;marketId?:string};
type Data={accounts:Account[];assets:Asset[];executionEnabled:boolean;quoteEnabled:boolean;notice?:string};
type ReferenceQuote={id:string;source_asset:string;source_units:string;source_decimals:number;fee_units:string;target_symbol:string;target_units:string;target_decimals:number;expires_at:string;market_provider:string;source_price_as_of:string;target_price_as_of:string;executable:boolean};
type Operation='crypto_buy'|'crypto_sell'|'crypto_swap';
const modes:{id:Operation;label:string;verb:string}[]=[{id:'crypto_buy',label:'Buy',verb:'Buy crypto'},{id:'crypto_sell',label:'Sell',verb:'Sell crypto'},{id:'crypto_swap',label:'Swap',verb:'Swap crypto'}];
const cash=(asset:string)=>asset==='USD'||asset==='USD:BANK';

export default function OrderWorkspace({hidden,intent,onSettled}:{hidden:boolean;intent?:'invest'|'sell'|'swap';onSettled?:()=>void}){
 const initial:Operation=intent==='sell'?'crypto_sell':intent==='swap'?'crypto_swap':'crypto_buy';
 const [data,setData]=useState<Data|null>(null),[directory,setDirectory]=useState<Awaited<ReturnType<typeof getCryptoCatalog>>>([]);
 const [operation,setOperation]=useState<Operation>(initial),[sourceAsset,setSourceAsset]=useState(''),[targetAsset,setTargetAsset]=useState(''),[amount,setAmount]=useState('');
 const [quote,setQuote]=useState<ReferenceQuote|null>(null),[remainingMs,setRemainingMs]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const reviewHeadingRef=useRef<HTMLHeadingElement>(null);
 const load=useCallback(async()=>{setError('');setBusy(true);try{setData(await api<Data>('orders'));}catch(e){setData(null);setError(e instanceof Error?e.message:'Trading information could not be loaded.');}finally{setBusy(false);}},[]);
 useEffect(()=>{void load();},[load]);
 useEffect(()=>{let mounted=true;void getCryptoCatalog().then(items=>{if(mounted)setDirectory(items);}).catch(()=>{});return()=>{mounted=false;};},[]);
 useEffect(()=>{if(!quote){setRemainingMs(0);return;}const update=()=>setRemainingMs(Math.max(0,Date.parse(quote.expires_at)-Date.now()));update();const timer=window.setInterval(update,250);reviewHeadingRef.current?.focus();return()=>window.clearInterval(timer);},[quote]);
 const assetChoices=useMemo(()=>{
  const byId=new Map<string,Asset>();
  for(const asset of data?.assets||[])if(!cash(asset.code))byId.set(asset.marketId||asset.id||asset.code,asset);
  for(const asset of directory)if(!byId.has(asset.id))byId.set(asset.id,{code:`CP:${asset.id.toUpperCase()}`,decimals:18,name:asset.name,symbol:asset.symbol,active:asset.active,id:asset.id,marketId:asset.id});
  return [...byId.values()].sort((a,b)=>(a.name||a.code).localeCompare(b.name||b.code));
 },[data?.assets,directory]);
 const accountChoices=(data?.accounts||[]).filter(a=>operation==='crypto_buy'?cash(a.asset):!cash(a.asset));
 const targetChoices=operation==='crypto_sell'?(data?.assets||[]).filter(a=>cash(a.code)):assetChoices;
 const format=(units:string,decimals:number)=>hidden?'••••••':formatLedgerUnits(units,decimals);
 const label=(code:string)=>{const asset=(data?.assets||[]).find(a=>a.code===code)||assetChoices.find(a=>a.code===code);return asset?`${asset.name||asset.code} (${asset.symbol||asset.code})`:code;};
 const selectedReceive=assetChoices.find(asset=>asset.code===targetAsset);
 const receiveSymbol=selectedReceive?.symbol||targetAsset.split(':')[0]||targetAsset;
 const receiveLogoId=selectedReceive?.marketId||selectedReceive?.id;
 const selectMode=(next:Operation)=>{setOperation(next);setSourceAsset('');setTargetAsset('');setAmount('');setQuote(null);setError('');setNotice('');};
 const requestQuote=async(e:React.FormEvent)=>{e.preventDefault();setError('');setNotice('');setQuote(null);setBusy(true);try{const result=await api<{quote:ReferenceQuote}>('orders','POST',{action:'quote',operation,sourceAsset,targetSymbol:targetAsset,amount});setQuote(result.quote);setNotice('Reference estimate ready. No order has been submitted or filled.');}catch(e){setError(e instanceof Error?e.message:'A reference quote could not be prepared.');}finally{setBusy(false);}};
 const confirm=async()=>{if(!quote)return;setBusy(true);setError('');setNotice('');try{await api('orders','POST',{action:'accept',quoteId:quote.id});setQuote(null);setNotice('Internal trade settled to your account ledger. No blockchain transfer was sent.');onSettled?.();await load();}catch(e){setError(e instanceof Error?e.message:'The order could not be settled.');}finally{setBusy(false);}};
 const quoteRemainingMs=quote?Math.max(0,Math.min(remainingMs||Number.POSITIVE_INFINITY,Date.parse(quote.expires_at)-Date.now())):0;
 const quoteExpired=!!quote&&quoteRemainingMs<=0,quoteProgress=Math.max(0,Math.min(100,quoteRemainingMs/300));
 return <section className="trade-workspace transaction-flow" aria-label="Buy, sell and swap crypto">
  <header className="trade-header"><div><p className="trade-eyebrow">CRYPTO ACCOUNT</p><h2>Trade crypto</h2><p>Buy, sell or swap assets using your recorded account balances.</p></div><button className="trade-refresh" type="button" onClick={()=>void load()} disabled={busy} aria-label="Refresh trading information" aria-busy={busy}>{busy&&<span className="trade-spinner" aria-hidden="true"/>}{busy?'Loading':'Refresh'}</button></header>
  {error&&<div className="trade-alert trade-alert-error" role="alert">{error}</div>}{notice&&<div className="trade-alert trade-alert-note" role="status">{notice}</div>}
  {!data?<div className={`trade-loading${busy?' is-loading':''}`} role="status" aria-live="polite">{busy?<><span className="trade-spinner" aria-hidden="true"/><span>Loading trading information…</span><div className="trade-skeleton" aria-hidden="true"><i/><i/><i/><b/></div></>:'Trading information could not be loaded. Refresh to retry.'}</div>:<>
   <div className="trade-mode-tabs" role="tablist" aria-label="Trade type">{modes.map(mode=><button key={mode.id} type="button" role="tab" aria-selected={operation===mode.id} className={operation===mode.id?'is-active':''} onClick={()=>selectMode(mode.id)}>{mode.label}</button>)}</div>
   <ol className="trade-steps" aria-label="Order steps"><li aria-current={!quote?'step':undefined}><span>1</span> Details</li><li aria-current={quote?'step':undefined}><span>2</span> Review</li><li><span>3</span> Confirm</li></ol>
   <div className="trade-layout"><form key={operation} className="trade-form" aria-busy={busy} onSubmit={requestQuote}>
    <div className="trade-form-title"><div><h3>{modes.find(m=>m.id===operation)?.verb}</h3><p>{operation==='crypto_buy'?'Pay with USD and choose a crypto asset.':operation==='crypto_sell'?'Sell from a recorded crypto balance into USD.':'Exchange one crypto balance for another.'}</p></div><span className="trade-secure">Internal ledger</span></div>
    <label className="trade-field"><span>{operation==='crypto_buy'?'Pay with':'Sell from'}</span><select required value={sourceAsset} onChange={e=>{const next=e.target.value;setSourceAsset(next);if(next===targetAsset)setTargetAsset('');setQuote(null);}}><option value="">Select a balance</option>{accountChoices.map(a=><option key={a.asset} value={a.asset}>{label(a.asset)} · Available {format(a.available_units,a.decimals)}</option>)}</select></label>
    {operation==='crypto_swap'&&<div className="trade-pivot-row"><span className="trade-pivot-line"/><button type="button" className="trade-pivot" aria-label="Reverse swap direction" title="Reverse swap direction" onClick={()=>{if(!sourceAsset||!targetAsset)return;const targetBalance=accountChoices.find(a=>a.asset===targetAsset);if(!targetBalance){setError('A recorded balance is required to swap in this direction.');return;}setSourceAsset(targetAsset);setTargetAsset(sourceAsset);setQuote(null);setError('');}}><span aria-hidden="true">↕</span></button><span className="trade-pivot-line"/></div>}
    <label className="trade-field"><span>{operation==='crypto_sell'?'Receive USD':'Receive'}</span><select required value={targetAsset} onChange={e=>{setTargetAsset(e.target.value);setQuote(null);}}><option value="">{operation==='crypto_swap'?'Choose receive asset':'Select an asset'}</option>{targetChoices.filter(a=>a.code!==sourceAsset).map(a=><option key={a.code} value={a.code}>{label(a.code)}</option>)}</select></label>
    {operation==='crypto_swap'&&targetAsset&&<div className="trade-receive-preview"><span className="trade-receive-icon"><AssetLogo symbol={receiveSymbol} coinId={receiveLogoId} size={34}/></span><span><small>RECEIVE ASSET</small><strong>{label(targetAsset)}</strong></span><span className="trade-receive-estimate">{quote&&!quoteExpired?`${format(quote.target_units,quote.target_decimals)} ${receiveSymbol}`:'Estimate after quote review'}</span></div>}
    <label className="trade-field"><span>Amount to {operation==='crypto_buy'?'spend':operation==='crypto_sell'?'sell':'swap'}</span><div className="trade-amount-wrap"><input required inputMode="decimal" autoComplete="off" maxLength={79} placeholder="0.00" value={amount} onChange={e=>{setAmount(e.target.value);setQuote(null);}}/><span>{sourceAsset?label(sourceAsset):'Amount'}</span></div></label>
    <p className="trade-help">A review quote shows the reference price, fee, receive amount and expiry before confirmation.</p>
    <button className="trade-primary" type="submit" aria-busy={busy} disabled={busy||!data.quoteEnabled||!sourceAsset||!targetAsset||!amount}>{busy?'Preparing quote…':'Review order'}</button>
   </form>
   <aside className="trade-summary"><div className="trade-summary-icon" aria-hidden="true">↗</div><h3>Trade with confidence</h3><ul><li>Orders use recorded balances, not practice funds.</li><li>Market data is a reference, not an execution venue.</li><li>Trades stay on the internal ledger; no blockchain transfer is sent.</li></ul><div className="trade-liquidity-note">A fill requires a matching customer offer or available treasury inventory.</div></aside></div>
   {quote&&<section className="trade-review" aria-label="Review order"><div className="trade-review-head"><div><p className="trade-eyebrow">ORDER REVIEW</p><h3>Confirm your trade details</h3></div><span className={quoteExpired?'trade-status-expired':quote.executable&&data.executionEnabled?'trade-status-ready':'trade-status-reference'}>{quoteExpired?'Quote expired':quote.executable&&data.executionEnabled?'Ready to settle':'Reference only'}</span></div><div className="trade-expiry" role="progressbar" aria-label="Quote time remaining" aria-valuemin={0} aria-valuemax={30} aria-valuenow={Math.ceil(quoteRemainingMs/1000)}><span style={{width:`${quoteProgress}%`}}/></div><p className="trade-expiry-label">{quoteExpired?'This quote expired. Request a fresh quote before confirming.':`Quote expires in ${Math.ceil(quoteRemainingMs/1000)} seconds.`}</p><div className="trade-review-grid"><div><span>You pay</span><strong>{format(quote.source_units,quote.source_decimals)} {label(quote.source_asset)}</strong></div><div><span>Fee</span><strong>{format(quote.fee_units,quote.source_decimals)} {label(quote.source_asset)}</strong></div><div><span>Estimated receive</span><strong>{format(quote.target_units,quote.target_decimals)} {label(quote.target_symbol)}</strong></div></div><p className="trade-reference">Reference data: {quote.market_provider} · observed {new Date(quote.target_price_as_of).toLocaleString()} · expires {new Date(quote.expires_at).toLocaleTimeString()}.</p>{quote.executable&&data.executionEnabled&&!quoteExpired?<button className="trade-primary" aria-busy={busy} disabled={busy} onClick={()=>void confirm()}>{busy?'Settling…':'Confirm and settle'}</button>:<p className="trade-liquidity-note">{quoteExpired?'This quote expired. Request a fresh review to continue.':'This quote is not currently fillable. It will not reserve funds or create a trade unless eligible liquidity is available and execution is enabled.'}</p>}</section>}
   <p className="trade-disclosure">Crypto prices are estimates from market data. A displayed asset or price does not guarantee liquidity, treasury inventory, custody, or a fill.</p>
  </>}
 </section>;
}
