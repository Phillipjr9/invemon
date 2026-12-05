import {useCallback,useEffect,useState} from 'react';
import {api} from '../services/api';
import {useLiveRefresh} from '../hooks/useLiveRefresh';
import './promotion-rewards.css';

type Reward={id:string;kind:string;amount_cents:string;created_at:string;status:string;credited?:boolean;locked?:boolean;reversed?:boolean};
type Data={settings:{signup_enabled:boolean;referral_enabled:boolean;signup_amount_cents:string;referral_amount_cents:string};code:string|null;balanceCents:string;lockedCents?:string;withdrawableCents?:string;rewards:Reward[];notice:string;limit:number};
const money=(cents:string)=>{try{const n=BigInt(cents);return `$${(n/100n).toLocaleString('en-US')}.${(n%100n).toString().padStart(2,'0')}`;}catch{return 'Unavailable';}};
const label=(kind:string)=>kind==='signup'?'Sign-up bonus':kind==='referrer'?'Referral — referrer':'Referral — new user';
const state=(reward:Reward)=>{
 if(reward.reversed)return 'credited then reversed';
 if(reward.status==='rejected')return 'not approved';
 if(reward.locked)return 'credited · pending review';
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
 const show=(cents?:string)=>(hiddenAmount?'••••••':cents===undefined?'Unavailable':money(cents));
 return <section className="rewards-page" aria-label="Promotional rewards">
  <header className="rewards-hero"><span>YOUR REWARDS</span><h2>Make more of every connection.</h2><p>Track your sign-up bonus, referral rewards and their current status in one place.</p></header>
  {error&&<div className="db-card" role="alert">{error} <button type="button" className="db-btn ghost" onClick={()=>void load()}>Retry rewards</button></div>}
  {!data?<p role="status">{error?'Rewards are currently unavailable.':'Loading rewards…'}</p>:<>
   <div className="rewards-summary" aria-label="Reward balances"><div className="db-card"><span>Approved rewards</span><strong>{show(data.balanceCents)}</strong></div><div className="db-card"><span>Released rewards</span><strong>{show(data.withdrawableCents)}</strong></div><div className="db-card"><span>Pending review</span><strong>{show(data.lockedCents)}</strong></div></div>
   <div className="rewards-programs"><section className="db-card"><span className="rewards-eyebrow">GETTING STARTED</span><h3>Sign-up bonus</h3><strong className="rewards-amount">{data.settings.signup_enabled?show(data.settings.signup_amount_cents):'Unavailable'}</strong><p>{data.settings.signup_enabled?'For eligible new accounts. Once credited, the bonus remains locked until its review is complete.':'The sign-up program is currently unavailable.'}</p></section>
    <section className="db-card"><span className="rewards-eyebrow">SHARE THE OPPORTUNITY</span><h3>Referral rewards</h3><strong className="rewards-amount">{data.settings.referral_enabled?show(data.settings.referral_amount_cents):'Unavailable'}</strong><p>{data.settings.referral_enabled?'Per eligible person after the invited person’s first verified, credited deposit. Rewards are withdrawable once credited.':'The referral program is currently unavailable.'}</p>
    {data.settings.referral_enabled&&(data.code?<div className="rewards-code"><span>Your referral code</span><strong>{data.code}</strong><button type="button" className="db-btn" onClick={async()=>{try{await navigator.clipboard.writeText(data.code!);setCopied('Referral code copied.');}catch{setCopied('Unable to copy. Select the code and copy it manually.');}}}>Copy code</button><span role="status">{copied}</span></div>:<button type="button" className="db-btn" disabled={busy} onClick={()=>void code()}>Create referral code</button>)}</section></div>
   <section className="db-card rewards-history"><h3>Reward history</h3><p>Recent reward credits and review status.</p>{!data.rewards.length?<p>No rewards recorded yet.</p>:<ul>{data.rewards.map(r=><li key={r.id}><div><strong>{label(r.kind)}</strong><small>{new Date(r.created_at).toLocaleDateString()} · {state(r)}</small></div><strong>{hiddenAmount?'••••••':money(r.amount_cents)}</strong></li>)}</ul>}<small>Showing the latest {data.limit} rewards. Totals reflect reward credits and reversals, not your current available account balance.</small></section>
   <p className="rewards-disclosure">Released rewards are included in your USD balance; the amount available to withdraw also depends on your current balance and any holds. Withdrawal requests require verified email, MFA, accepted policies and review. Approval of a withdrawal is not payment. Program eligibility and availability may change.</p>
  </>}
 </section>;
}
