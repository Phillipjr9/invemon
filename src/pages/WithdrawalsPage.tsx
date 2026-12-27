import {readWithdrawalAttempt,saveWithdrawalAttempt,clearWithdrawalAttempt} from '../utils/withdrawal-draft';
import {balancePrivacy} from '../utils/balance-privacy';
import {useUnsavedChanges} from '../hooks/useUnsavedChanges';
import WithdrawalTimeline from '../components/WithdrawalTimeline';
import '../components/transaction-motion.css';
import {useCallback,useEffect,useState} from 'react';
import {useLiveRefresh} from '../hooks/useLiveRefresh';
import {api} from '../services/api';
import {formatLedgerUnits} from '../utils/ledger-display';
import {Wordmark} from './HomePage';
import './funding-page.css';
import './withdrawal-page.css';

type Destination={id:string;label:string;kind:string;asset:string;masked:string};
const demoAsset="IUSD-DEMO:BSC-TESTNET";
type Request={demo_hash:string|null;payout_prepared:boolean;payout_recorded:boolean;payout_completed:boolean;failure_reason:string|null;failure_at:string|null;refund_recorded:boolean;refund_at:string|null;id:string;asset:string;units:string;decimals:number;state:string;decision:string;reason:string;label:string;masked:string;created_at:string};
type Account={id:string;asset:string;available_units:string;reserved_units:string;decimals:number};
type Data={destinations:Destination[];requests:Request[];accounts:Account[];submissionEnabled:boolean;incidentPaused?:boolean;destinationStorageEnabled:boolean;nextCursor:string|null};
const cryptoAsset=(asset:string)=>asset.includes(':')&&!asset.startsWith('USD:');
const status=(r:Request)=>r.refund_recorded?'Unsuccessful · amount restored to balance':r.failure_reason?'Unsuccessful · return pending':r.payout_completed?'Completed · admin confirmation recorded':r.payout_recorded?'Pending · transfer sent, awaiting completion confirmation':r.payout_prepared?'Pending · payment being handled':r.state==='consumed'?'Pending · awaiting payment confirmation':r.state==='released'?(r.decision==='rejected'?'Rejected':'Cancelled'):r.decision==='approved'?'Pending · approved, awaiting payment':r.decision==='reviewing'?'Pending · under review':'Pending review';
const emptyWallet={label:'',address:'',memo:'',holder:'',bankName:'',routing:'',account:'',accountType:'checking'};
export default function WithdrawalsPage({userId}:{userId?:string}){
 const hidden=balancePrivacy(userId);
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [attempt]=useState(()=>readWithdrawalAttempt(userId));
 const [destination,setDestination]=useState(attempt?.destination||''),[amount,setAmount]=useState(attempt?.amount||'');
 const [cancelId,setCancelId]=useState('');
 const [requestKey,setRequestKey]=useState(()=>attempt?.requestKey||crypto.randomUUID()),[locked,setLocked]=useState(Boolean(attempt));
 const [wallet,setWallet]=useState(emptyWallet);
 const [walletOpen,setWalletOpen]=useState(false);
 const [kind,setKind]=useState<'crypto'|'ach'|'wire'>('crypto');
 const dirty=Boolean(amount||locked||Object.values(wallet).some(Boolean));
 useUnsavedChanges(dirty);
 const load=useCallback(async()=>{setBusy(true);try{setData(await api<Data>('withdrawals'));setError('');}catch(e){setData(null);setError(e instanceof Error?e.message:'Withdrawals unavailable.');}finally{setBusy(false);}},[]);
 const sync=useCallback(async()=>{try{setData(await api<Data>('withdrawals'));setError('');}catch(e){setError(e instanceof Error?e.message:'Automatic updates unavailable.');}},[]);
 useEffect(()=>{void load();},[load]);
 useLiveRefresh(sync,Boolean(data),30000);
 const loadOlder=async()=>{if(!data?.nextCursor)return;setBusy(true);setError('');try{const page=await api<Data>('withdrawals?before='+encodeURIComponent(data.nextCursor));setData(old=>old?{...old,requests:[...old.requests,...page.requests.filter(r=>!old.requests.some(x=>x.id===r.id))],nextCursor:page.nextCursor}:old);}catch(e){setError(e instanceof Error?e.message:'Unable to load older requests.');}finally{setBusy(false);}};
 const changeWallet=(name:keyof typeof emptyWallet,value:string)=>setWallet(current=>({...current,[name]:value}));
 const destinations=data?.destinations.filter(item=>item.kind==='crypto'&&cryptoAsset(item.asset)||item.kind==='ach'&&['USD','USD:BANK'].includes(item.asset)||item.kind==='wire'&&['USD','USD:BANK'].includes(item.asset))||[];
 const assets=data?.accounts.filter(account=>kind==='crypto'?cryptoAsset(account.asset):['USD','USD:BANK'].includes(account.asset))||[];
 const submitWallet=async(event:React.FormEvent<HTMLFormElement>)=>{
  event.preventDefault();setError('');setNotice('');setBusy(true);
  try{await api('withdrawals','POST',{action:'save-destination',kind,asset:walletAsset,label:wallet.label,...(kind==='crypto'?{address:wallet.address,memo:wallet.memo}:{holder:wallet.holder,bankName:wallet.bankName,routing:wallet.routing,account:wallet.account,accountType:wallet.accountType})});setWallet(emptyWallet);setWalletOpen(false);setNotice(`${kind==='crypto'?'Wallet':'Bank destination'} saved securely. No transfer was initiated.`);await load();}
  catch(err){setError(err instanceof Error?err.message:'Unable to save destination.');}finally{setBusy(false);}
 };
 const [walletAsset,setWalletAsset]=useState('');
 const submitWithdrawal=async(event:React.FormEvent<HTMLFormElement>)=>{
  event.preventDefault();if(!window.confirm('Reserve these funds for withdrawal review? This request does not initiate a transfer.'))return;
  setError('');setNotice('');if(!saveWithdrawalAttempt(userId,{requestKey,destination,amount})){setError('This browser could not save the retry key. Enable session storage before submitting to avoid duplicate requests.');return;}
  setBusy(true);setLocked(true);
  try{const result=await api<{id:string}>('withdrawals','POST',{action:'request',id:destination,amount,requestKey});setNotice(`Withdrawal request submitted. Reference: ${result.id}. No transfer was initiated.`);setAmount('');clearWithdrawalAttempt(userId);setRequestKey(crypto.randomUUID());setLocked(false);await load();}
  catch(err){setError((err instanceof Error?err.message:'Request failed.')+' Check the automatically updated history before retrying. Retry uses the same request key and details.');}finally{setBusy(false);}
 };
 const cancel=async(event:React.FormEvent<HTMLFormElement>)=>{event.preventDefault();setError('');setNotice('');setBusy(true);try{await api('withdrawals','POST',{action:'cancel',id:cancelId});setNotice('Withdrawal cancelled. Reserved funds released.');setCancelId('');await load();}catch(err){setError(err instanceof Error?err.message:'Cancellation failed.');}finally{setBusy(false);}};
 return <main className="funding-page withdrawal-page transaction-flow" onClick={event=>{const anchor=(event.target as HTMLElement).closest('a');if(anchor?.getAttribute('href')?.startsWith('#')&&dirty&&!window.confirm('Leave this withdrawal draft? Reconcile any uncertain request in history before submitting again.'))event.preventDefault();}}>
  <header className="withdrawal-topbar"><Wordmark/><nav className="funding-row" aria-label="Withdrawal navigation"><a href="#policies">Policies</a><a href="#funding">Deposits</a><a href="#support">Support</a><a href="#dashboard" className="db-btn">Back to dashboard</a></nav></header>
  <section className="funding-intro withdrawal-hero"><span className="funding-eyebrow">YOUR ACCOUNT / WITHDRAWALS</span><h1>Choose how<br/>you want to withdraw.</h1><p>Save a crypto wallet, US ACH account, or domestic wire destination. Choose the destination type and enter its details below. Requests are reviewed manually; submitting one does not initiate a transfer.</p><div className="withdrawal-hero-note"><span aria-hidden="true">↗</span><span><strong>Three destination types</strong><small>Crypto wallet · US ACH · US domestic wire</small></span></div></section>
  {error&&<p className="withdrawal-alert" role="alert">{error}</p>}{notice&&<p className="flow-success" role="status">{notice}</p>}{busy&&<p className="flow-pending" role="status">Updating withdrawal records…</p>}
  {!data?<section className="funding-card withdrawal-empty"><h2>Withdrawal records</h2><p>{error?'Withdrawal records are unavailable. Updates retry automatically while this page is visible.':'Loading your withdrawal account…'}</p><a className="db-btn" href="#login">Sign in</a></section>:<>
   <section className="withdrawal-status-banner"><span className="withdrawal-status-icon" aria-hidden="true">{data.incidentPaused?'Ⅱ':'↗'}</span><div><strong>{data.incidentPaused?'New withdrawal requests are temporarily paused.':data.submissionEnabled?'Request review is available.':'Withdrawal requests are not currently enabled.'}</strong><p>Requests reserve funds for review only. No bank or wallet transfer happens when you submit. Verified email, MFA and accepted account policies are required. Password re-entry is not required.</p></div></section>
   {data.accounts.some(a=>a.asset===demoAsset)&&<section className="withdrawal-status-banner"><div>
    <strong>iUSD-DEMO · BNB Smart Chain Testnet only</strong>
    <p>Practice tokens have no cash value and cannot be redeemed. Use a test wallet on chain 97. Transfers and addresses are public. Your wallet may require a manual token import.</p>
   </div></section>}
   <div className="withdrawal-grid">
    <section className="funding-card withdrawal-card withdrawal-wallet-card"><div className="withdrawal-card-heading"><span className="withdrawal-step">01 · DESTINATION</span><h2>Your saved destinations</h2><p>Bank and wallet details are encrypted; only masked details appear here. Verify every destination independently before saving.</p></div>
     {!destinations.length?<div className="withdrawal-inline-empty"><strong>No destinations saved yet</strong><span>Add a wallet, US ACH account or domestic wire destination to request a withdrawal.</span></div>:<ul className="withdrawal-wallet-list">{destinations.map(item=><li key={item.id}><span className="withdrawal-wallet-icon" aria-hidden="true">{item.kind==='crypto'?'◈':item.kind==='ach'?'⇄':'⌁'}</span><div><strong>{item.label}</strong><small>{item.kind.toUpperCase()} · {item.asset} · {item.masked}</small></div><span className="withdrawal-wallet-badge">Saved</span></li>)}</ul>}
     <button type="button" className="db-btn withdrawal-secondary" aria-expanded={walletOpen} onClick={()=>setWalletOpen(open=>!open)}>{walletOpen?'Close destination form':'＋ Add a destination'}</button>
     {walletOpen&&<form className="withdrawal-form" onSubmit={submitWallet}>
      <fieldset className="withdrawal-method-picker"><legend>Destination type</legend><label><input type="radio" name="withdrawal-kind" checked={kind==='crypto'} onChange={()=>{setKind('crypto');setWalletAsset('');}}/> Crypto wallet</label><label><input type="radio" name="withdrawal-kind" checked={kind==='ach'} onChange={()=>{setKind('ach');setWalletAsset('');}}/> US ACH</label><label><input type="radio" name="withdrawal-kind" checked={kind==='wire'} onChange={()=>{setKind('wire');setWalletAsset('');}}/> US domestic wire</label></fieldset>
      <label>Destination name<input required maxLength={80} value={wallet.label} onChange={event=>changeWallet('label',event.target.value)} placeholder={kind==='crypto'?'My BTC wallet':'My bank account'}/></label>
      <label>Asset<select required value={walletAsset} onChange={event=>{setWalletAsset(event.target.value);changeWallet("memo","");}}><option value="">Select an asset</option>{assets.map(account=><option key={account.id} value={account.asset}>{account.asset}</option>)}</select></label>
      {walletAsset===demoAsset?<><label>Testnet wallet address<input required autoComplete="off" pattern="0x[0-9a-fA-F]{40}" value={wallet.address} onChange={event=>changeWallet('address',event.target.value)} placeholder="0x…"/></label><p>iUSD-DEMO only. Do not use an exchange deposit address.</p></>:kind==='crypto'?<><label>Wallet address<input required autoComplete="off" maxLength={180} value={wallet.address} onChange={event=>changeWallet('address',event.target.value)} placeholder="Paste the receiving address"/></label><label>Memo or destination tag <span className="withdrawal-optional">Optional</span><input autoComplete="off" maxLength={120} value={wallet.memo} onChange={event=>changeWallet('memo',event.target.value)} placeholder="Only if your wallet requires one"/></label><p className="withdrawal-field-note">Address formatting cannot verify ownership or network compatibility. A wrong network or missing memo may permanently lose funds.</p></>:<><label>Account holder name<input required maxLength={100} value={wallet.holder} onChange={event=>changeWallet('holder',event.target.value)}/></label><label>Bank name<input required maxLength={100} value={wallet.bankName} onChange={event=>changeWallet('bankName',event.target.value)}/></label><label>US routing number<input required inputMode="numeric" maxLength={9} value={wallet.routing} onChange={event=>changeWallet('routing',event.target.value)}/></label><label>Bank account number<input required inputMode="numeric" maxLength={17} value={wallet.account} onChange={event=>changeWallet('account',event.target.value)}/></label><label>Account type<select value={wallet.accountType} onChange={event=>changeWallet('accountType',event.target.value)}><option value="checking">Checking</option><option value="savings">Savings</option></select></label><p className="withdrawal-field-note">ACH and domestic wire destinations are currently represented as saved bank instructions. An approved request still requires an authorized manual payout; submitting does not send money.</p></>}
      <button className="db-btn withdrawal-primary" disabled={busy||!data.destinationStorageEnabled||!assets.length}>{busy?'Saving…':'Save destination securely'}</button>
      {!assets.length&&<p role="note">No eligible asset or matching balance account is available yet.</p>}{!data.destinationStorageEnabled&&<p role="note">Encrypted wallet storage is not configured.</p>}
     </form>}
    </section>
    <section className="funding-card withdrawal-card withdrawal-request-card"><div className="withdrawal-card-heading"><span className="withdrawal-step">02 · REQUEST</span><h2>Request a withdrawal</h2><p>Choose a saved wallet. The request reserves the entered amount in the same asset; it does not convert currency or initiate a transfer.</p></div>
     <h3 className="withdrawal-subheading">Available balances</h3>
     {!data.accounts.length?<p className="withdrawal-inline-empty">No balance accounts are available.</p>:<ul className="withdrawal-balance-list">{data.accounts.map(account=><li key={account.id}><span>{account.asset}</span><strong>{hidden?'••••••':formatLedgerUnits(account.available_units,account.decimals)} <small>available</small></strong><small>{hidden?'••••••':formatLedgerUnits(account.reserved_units,account.decimals)} reserved</small></li>)}</ul>}
     <form className="withdrawal-form" onSubmit={submitWithdrawal}>
      <label>Transfer destination<select aria-label="Transfer destination" required disabled={locked||!destinations.length} value={destination} onChange={event=>setDestination(event.target.value)}><option value="">Choose a saved destination</option>{destinations.map(item=><option key={item.id} value={item.id}>{item.label} · {item.kind.toUpperCase()} · {item.asset} · {item.masked}</option>)}</select></label>
      <label>Amount<input required disabled={locked} value={amount} inputMode="decimal" autoComplete="off" maxLength={79} onChange={event=>setAmount(event.target.value)} placeholder="0.00"/></label>
      <p className="withdrawal-field-note">Enter the full amount to reserve in the destination’s asset. No conversion or fee deduction is applied by this request form.</p>
      <button className="db-btn withdrawal-primary" disabled={busy||locked||!data.submissionEnabled||!destinations.length}>{locked?'Retry same withdrawal request':'Submit withdrawal request'}</button>
      {locked&&<p className="withdrawal-field-note">Details and retry key are locked after an attempt to prevent a second, different request. Check the automatically updated history before retrying. No password is stored with the draft.</p>}
     </form>
    </section>
   </div>
   <section className="funding-card withdrawal-history-card"><div className="withdrawal-card-heading"><span className="withdrawal-step">03 · TRACKING</span><h2>Withdrawal history</h2><p>Track review and payout records. A recorded send or completion is an administrator record, not independent proof of receipt.</p></div>
    {!data.requests.length?<div className="withdrawal-inline-empty"><strong>No withdrawal requests yet</strong><span>Your requests and their status will appear here.</span></div>:<ul className="withdrawal-queue">{data.requests.map(request=><li key={request.id}><div className="withdrawal-history-main"><div className="withdrawal-history-amount"><strong>{hidden?'••••••':formatLedgerUnits(request.units,request.decimals)} {request.asset}</strong><span className="withdrawal-state-chip">{status(request)}</span></div>{request.failure_reason&&<p>Reason: {request.failure_reason}{request.failure_at&&<> · {new Date(request.failure_at).toLocaleString()}</>}</p>}{request.refund_at&&<p>Amount restored: {new Date(request.refund_at).toLocaleString()}</p>}<small>{request.label} · {request.masked}<br/>{new Date(request.created_at).toLocaleString()} · Reference {request.id}</small>{request.asset===demoAsset&&<p>Testnet only · No cash value {request.demo_hash&&<a href={"https://testnet.bscscan.com/tx/"+request.demo_hash} target="_blank" rel="noreferrer">View testnet transfer</a>}</p>}<WithdrawalTimeline id={request.id}/></div>{request.state==='held'&&!['approved','rejected'].includes(request.decision)&&<button type="button" className="db-btn withdrawal-secondary" disabled={busy} onClick={()=>{setCancelId(request.id);}}>Cancel request</button>}</li>)}</ul>}
    {data.nextCursor&&<button className="db-btn withdrawal-secondary" disabled={busy} onClick={()=>void loadOlder()}>Load older requests</button>}
    {cancelId&&<form className="withdrawal-cancel-form" aria-label="Cancel withdrawal" onSubmit={cancel}><p>Cancel this request and release its reserved funds?</p><button className="db-btn withdrawal-primary" disabled={busy}>Confirm cancellation</button><button type="button" className="db-btn withdrawal-secondary" onClick={()=>{setCancelId('');}}>Keep request</button></form>}
   </section>
  </>}
  <footer className="deposit-footer"><Wordmark/><span>© {new Date().getFullYear()} Invemon.</span><a href="#dashboard">Dashboard</a><a href="#funding">Deposits</a><a href="#support">Support</a><p>Wallet, ACH and domestic wire requests are reviewed manually. Submitting a request does not initiate a transfer.</p></footer>
 </main>;
}
