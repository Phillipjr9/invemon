import {useCallback,useEffect,useState} from 'react';
import {api} from '../services/api';
import {useLiveRefresh} from '../hooks/useLiveRefresh';

type Reward={id:string;kind:string;amount_cents:string;created_at:string;status:string};
type Data={settings:{signup_enabled:boolean;referral_enabled:boolean;signup_amount_cents:string;referral_amount_cents:string};code:string|null;balanceCents:string;rewards:Reward[];notice:string;limit:number};
const money=(cents:string)=>{try{const n=BigInt(cents);return `$${(n/100n).toLocaleString('en-US')}.${(n%100n).toString().padStart(2,'0')}`;}catch{return 'Unavailable';}};
export default function PromotionRewards({hiddenAmount=false}:{hiddenAmount?:boolean}){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState('');
 const load=useCallback(async()=>{try{setData(await api<Data>('account?view=promotions'));setError('');}catch(e){setError(e instanceof Error?e.message:'Promotions unavailable.');}},[]);
 useEffect(()=>{void load();},[load]);
 // Background reads only: the card updates automatically while it is visible.
 useLiveRefresh(load,true,10000);
 const code=async()=>{setBusy(true);try{await api('account','POST',{action:'promotion-code'});await load();}catch(e){setError(e instanceof Error?e.message:'Could not create referral code.');}finally{setBusy(false);}};
 return <section className="db-card" aria-label="Promotional rewards"><div className="db-card-head"><h2>Promotional rewards</h2></div>
 {error&&<p role="alert">{error}</p>}{!data?<p>Promotional rewards unavailable or loading.</p>:<><strong>{hiddenAmount?'••••••':money(data.balanceCents)}</strong><p role="note">{data.notice} No use or redemption of these credits is currently implemented.</p>
 <p>Sign-up reward: {data.settings.signup_enabled?`${hiddenAmount?'••••••':money(data.settings.signup_amount_cents)} for qualifying new sign-ups`:'program disabled'}. Referral program: {data.settings.referral_enabled?`${hiddenAmount?'••••••':money(data.settings.referral_amount_cents)} per eligible person`:'disabled'}. Amounts may change; referral amount is set when the first qualifying deposit is credited. Eligible rewards are reviewed before being credited.</p>
 {data.settings.referral_enabled&&(data.code?<p>Your referral code: <strong>{data.code}</strong> <button type="button" className="db-btn" onClick={async()=>{try{await navigator.clipboard.writeText(data.code!);setCopied('Referral code copied.');}catch{setCopied('Unable to copy. Select the code and copy it manually.');}}}>Copy code</button> <span role="status">{copied}</span><br/><small>Share this code with someone creating a new account. Both rewards require a first verified, credited deposit and approval.</small></p>:<button className="db-btn" disabled={busy} onClick={()=>void code()}>Create referral code</button>)}
 <h3>Reward history</h3>{!data.rewards.length?<p>No rewards recorded.</p>:<ul>{data.rewards.map(r=><li key={r.id}>{r.kind==='signup'?'Sign-up':r.kind==='referrer'?'Referral — referrer':'Referral — new user'} · {hiddenAmount?'••••••':money(r.amount_cents)} · {r.status} <small>({new Date(r.created_at).toLocaleDateString()})</small></li>)}</ul>}<small>Shows the latest {data.limit} rewards; balance includes all approved rewards. This view updates automatically.</small></>}
 </section>;
}
