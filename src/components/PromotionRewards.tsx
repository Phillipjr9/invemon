import {useCallback,useEffect,useState} from 'react';
import {api} from '../services/api';
import {useLiveRefresh} from '../hooks/useLiveRefresh';

type Reward={id:string;kind:string;amount_cents:string;created_at:string;status:string;credited?:boolean;locked?:boolean;reversed?:boolean};
type Data={settings:{signup_enabled:boolean;referral_enabled:boolean;signup_amount_cents:string;referral_amount_cents:string};code:string|null;balanceCents:string;lockedCents?:string;withdrawableCents?:string;rewards:Reward[];notice:string;limit:number};
const money=(cents:string)=>{try{const n=BigInt(cents);return `$${(n/100n).toLocaleString('en-US')}.${(n%100n).toString().padStart(2,'0')}`;}catch{return 'Unavailable';}};
const label=(kind:string)=>kind==='signup'?'Sign-up bonus':kind==='referrer'?'Referral — referrer':'Referral — new user';
const state=(reward:Reward)=>{
 if(reward.reversed)return 'credited then reversed';
 if(reward.status==='rejected')return 'not approved';
 if(reward.locked)return 'credited · locked until Super Admin approval';
 if(reward.status==='approved')return reward.credited?'credited · withdrawable':'approved';
 return reward.credited?'credited · awaiting review':'awaiting review';
};
export default function PromotionRewards({hiddenAmount=false}:{hiddenAmount?:boolean}){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState('');
 const load=useCallback(async()=>{try{setData(await api<Data>('account?view=promotions'));setError('');}catch(e){setError(e instanceof Error?e.message:'Promotions unavailable.');}},[]);
 useEffect(()=>{void load();},[load]);
 // Background reads only: the card updates automatically while it is visible.
 useLiveRefresh(load,true,10000);
 const code=async()=>{setBusy(true);try{await api('account','POST',{action:'promotion-code'});await load();}catch(e){setError(e instanceof Error?e.message:'Could not create referral code.');}finally{setBusy(false);}};
 const show=(cents?:string)=>(hiddenAmount?'••••••':money(cents??'0'));
 return <section className="db-card" aria-label="Promotional rewards"><div className="db-card-head"><h2>Promotional rewards</h2></div>
 {error&&<p role="alert">{error}</p>}{!data?<p>Promotional rewards unavailable or loading.</p>:<><dl className="promotion-totals">
  <div><dt>Total bonus credit</dt><dd>{show(data.balanceCents)}</dd></div>
  <div><dt>Withdrawable now</dt><dd>{show(data.withdrawableCents)}</dd></div>
  <div><dt>Locked pending approval</dt><dd>{show(data.lockedCents)}</dd></div>
 </dl>
 <p role="note">{data.notice}</p>
 <p>Sign-up bonus: {data.settings.signup_enabled?`${show(data.settings.signup_amount_cents)} for new accounts, credited to your USD portfolio and released for withdrawal after Super Admin approval`:'program disabled'}. Referral bonus: {data.settings.referral_enabled?`${show(data.settings.referral_amount_cents)} per eligible person, credited and withdrawable automatically after the invited person's first verified, credited deposit`:'program disabled'}. The referral amount is captured when that deposit is credited; Super Admin can change or switch off either program.</p>
 {data.settings.referral_enabled&&(data.code?<p>Your referral code: <strong>{data.code}</strong> <button type="button" className="db-btn" onClick={async()=>{try{await navigator.clipboard.writeText(data.code!);setCopied('Referral code copied.');}catch{setCopied('Unable to copy. Select the code and copy it manually.');}}}>Copy code</button> <span role="status">{copied}</span><br/><small>Share this code with someone creating a new account. Both referral rewards require a first verified, credited deposit; they do not need admin approval.</small></p>:<button className="db-btn" disabled={busy} onClick={()=>void code()}>Create referral code</button>)}
 <p><small>Bonuses that are withdrawable appear in your portfolio balance and can be requested from Withdrawals. Withdrawals still require a verified email, MFA, accepted policies and manual review; approval of a withdrawal is not payment.</small></p>
 <h3>Reward history</h3>{!data.rewards.length?<p>No rewards recorded.</p>:<ul>{data.rewards.map(r=><li key={r.id}>{label(r.kind)} · {hiddenAmount?'••••••':money(r.amount_cents)} · {state(r)} <small>({new Date(r.created_at).toLocaleDateString()})</small></li>)}</ul>}<small>Shows the latest {data.limit} rewards; the total includes all credited bonuses. This view updates automatically.</small></>}
 </section>;
}
