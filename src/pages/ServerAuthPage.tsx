import SignupAddressFields from '../components/SignupAddressFields';
import GoogleSignIn from '../components/GoogleSignIn';
import {useEffect,useRef} from 'react';
import TurnstileChallenge, {type ChallengeHandle} from '../components/TurnstileChallenge';
import PasswordInput from '../components/PasswordInput';
import OtpInput from '../components/OtpInput';
import policies from '../../shared/legal-policies.json';
import './legal-page.css';
import Picture from '../components/Picture';
import { useState, type FormEvent } from 'react';
import { accountAction,api } from '../services/api';
import type { InvestmentAccount } from '../components/Dialogs';
import { COUNTRIES, RISK_BLUEPRINTS } from '../services/auth';
import { Wordmark } from './HomePage';
import './auth.css';
import './login.css';
import './login-editorial.css';

type Props = { register: boolean; onBack: () => void; onSwitch: () => void; onComplete: (account: InvestmentAccount) => void };
export default function ServerAuthPage({ register, onBack, onSwitch, onComplete }: Props) {
 const formRef=useRef<HTMLFormElement>(null);
 const challengeRef=useRef<ChallengeHandle>(null);
 const [captcha,setCaptcha]=useState<{status:'loading'|'disabled'|'enabled'|'unavailable';siteKey?:string}>({status:'loading'});
 const [captchaToken,setCaptchaToken]=useState('');
 useEffect(()=>{let active=true;api<{capabilities?:{turnstile?:{status:'disabled'|'enabled'|'unavailable';siteKey?:string}}}>('account').then(result=>{if(active)setCaptcha(result.capabilities?.turnstile||{status:'disabled'});}).catch(()=>{if(active)setCaptcha({status:'unavailable'});});return()=>{active=false;};},[]);
 const getCaptcha=()=>{if(captcha.status==='disabled')return undefined;if(captcha.status!=='enabled')throw new Error('Bot verification is unavailable. Please try again later.');if(!captchaToken)throw new Error('Complete the bot verification and try again.');return captchaToken;};
 const resetCaptcha=()=>{setCaptchaToken('');challengeRef.current?.reset();};
 const googleSignupData=()=>{
  if(!formRef.current)throw new Error('Reload signup to continue.');
  const data=Object.fromEntries(new FormData(formRef.current));
  for(const key of ['termsAccepted','privacyAcknowledged','riskAcknowledged','adultConfirmed'])if(data[key]!=='on')throw new Error('Review and accept all account-policy acknowledgements above before Google signup.');
  const hasAddress=['addressLine1','addressLine2','addressCity','addressRegion','addressPostalCode'].some(key=>String(data[key]||'').trim());
  if(hasAddress&&(!String(data.addressLine1||'').trim()||!String(data.addressCity||'').trim()))throw new Error('Complete your street address and city/town, or clear the optional address fields.');
  delete data.password;delete data.email;
  return {...data,policyVersion:policies.version,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true};
 };
 const [country,setCountry] = useState(COUNTRIES[0]);
 const [busy, setBusy] = useState(false), [error, setError] = useState('');
 const [recover, setRecover] = useState(false), [recoverVerify,setRecoverVerify]=useState(false), [notice, setNotice] = useState('');
 // Set after signup when the server requires email verification before sign-in.
 const [verifying,setVerifying]=useState(''),[resendBusy,setResendBusy]=useState(false);
 const [otpRequired,setOtpRequired]=useState(false),[mfaRequired,setMfaRequired]=useState(false);
 const [emailOtp,setEmailOtp]=useState(''),[mfaCode,setMfaCode]=useState('');
 // Credentials stay only in memory while the email OTP and optional authenticator code are verified.
 const pendingLogin=useRef<{email:string;password:string}|null>(null);
 const submit = async (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault(); if (busy) return;
  const data = Object.fromEntries(new FormData(event.currentTarget)); setBusy(true); setError('');
  try { if (recover) { await accountAction(recoverVerify?'request-verification-email':'request-reset', {email:data.email,...(recoverVerify?{turnstileToken:getCaptcha()}:{})}); setNotice(recoverVerify?'If an eligible account exists and delivery succeeds, a verification link will arrive shortly. Check spam too.':'If an eligible account exists and delivery succeeds, a reset link will arrive shortly. Check spam too.'); return; }
   const turnstileToken=getCaptcha();
   const result = await accountAction(register ? 'register' : 'login', register ? {...data,turnstileToken,policyVersion:policies.version,termsAccepted:data.termsAccepted==='on',privacyAcknowledged:data.privacyAcknowledged==='on',riskAcknowledged:data.riskAcknowledged==='on',adultConfirmed:data.adultConfirmed==='on'} : {...data,turnstileToken});
   if (result.emailOtpRequired && !register && !recover) { pendingLogin.current={email:String(data.email),password:String(data.password)}; setOtpRequired(true);setMfaRequired(Boolean(result.mfaRequired));setNotice(`A one-time sign-in code was sent to ${String(data.email)}. It expires in 10 minutes.`); return; }
   // With email delivery configured the server deliberately issues no session
   // until the address is verified. Signing the visitor in here would only
   // produce a dashboard that fails every authenticated request.
   if (register && result.requiresVerification) { setVerifying(String(data.email||'')); setNotice(''); return; }
   if (!result.account) throw new Error('No account returned. Try again.');
   onComplete(result.account); }
  catch (err) { setError(err instanceof Error ? err.message : 'Unable to sign in.'); } finally { if(!recover||recoverVerify)resetCaptcha();setBusy(false); }
 };
 const submitOtp = async (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault(); if(busy || !pendingLogin.current)return;
  const form=new FormData(event.currentTarget),emailCode=String(form.get('emailCode')||''),code=String(form.get('code')||'');
  setBusy(true);setError('');
  try {
   const result=await accountAction('login',{...pendingLogin.current,emailCode,...(mfaRequired?{code}:{}),turnstileToken:getCaptcha()});
   if(!result.account)throw new Error('Unable to verify the sign-in code. Try again.');
   pendingLogin.current=null;setOtpRequired(false);setMfaRequired(false);onComplete(result.account);
  } catch(err) {setError(err instanceof Error?err.message:'Unable to verify the sign-in code.');}
  finally {resetCaptcha();setBusy(false);}
 };
 const resendOtp=async()=>{
  if(busy||!pendingLogin.current)return;setBusy(true);setError('');setNotice('');
  try{await accountAction('login',{...pendingLogin.current,turnstileToken:getCaptcha()});setNotice('A new sign-in code was sent if your account is eligible. The previous code is no longer valid.');}
  catch(err){setError(err instanceof Error?err.message:'Unable to send another code. Try again later.');}
  finally{resetCaptcha();setBusy(false);}
 };
 const cancelOtp=()=>{pendingLogin.current=null;setOtpRequired(false);setMfaRequired(false);setError('');setNotice('');};
 const captchaChallenge=<>
  {captcha.status==='enabled'&&captcha.siteKey&&<TurnstileChallenge ref={challengeRef} siteKey={captcha.siteKey} onToken={setCaptchaToken}/>}
  {captcha.status==='unavailable'&&<p role="alert">Bot verification is unavailable. Please try again later.</p>}
 </>;
 return <div className="login-shell server-auth"><aside className="login-panel editorial-panel">
  <Picture className="login-editorial-photo" name="/assets/new-york-flatiron" fallback="/assets/new-york-flatiron.jpg" widths={[1600]} alt="New York’s Flatiron Building, looking upward" loading="eager" fetchPriority="low" />
  <header className="login-panel-top"><button type="button" onClick={onBack} aria-label="Back to website"><Wordmark light /></button></header>
  <div className="login-editorial-copy"><span className="login-editorial-kicker">A LONGER-TERM PERSPECTIVE</span><h2>Great things<br />are built<br /><em>over time.</em></h2><p>Your own space to explore a more considered approach.</p></div>
 </aside><main className="login-main"><div className="login-form-wrap"><section className="login-section">
  <span className="login-welcome">{register ? 'YOUR NEXT CHAPTER' : 'WELCOME BACK'}</span><h1>{verifying||otpRequired ? 'Check your inbox' : recover ? (recoverVerify?'Resend email verification':'Recover your account') : register ? 'Create your account' : 'Sign in to Invenmon'}</h1>
  <p className="login-lede">{otpRequired ? `Enter the code sent to ${pendingLogin.current?.email||'your email'} to finish signing in${mfaRequired?' and also provide your authenticator or recovery code':''}.` : 'Secure account access. Funding and internal crypto trading depend on enabled services, eligibility and available inventory. Registration does not open a brokerage account.'}</p>
  {error && !otpRequired && <p className="login-alert is-error" role="alert">{error}</p>}
  {notice && <p role="status" className="login-alert">{notice}</p>}
  {verifying ? <>
   <p className="login-lede">Your account was created. A single-use verification link was requested for <strong>{verifying}</strong>. Open it to activate sign-in, then return here and log in. Delivery depends on the configured email provider, so check spam before requesting another link.</p>
   <p><small>Any bonus credited at signup appears in your portfolio once you sign in. Withdrawals always require a verified email, MFA and manual review.</small></p>
   {captchaChallenge}
   <button className="login-back" type="button" disabled={resendBusy} onClick={async()=>{setResendBusy(true);setError('');setNotice('');try{await accountAction('request-verification-email',{email:verifying,turnstileToken:getCaptcha()});setNotice('If the account is eligible and delivery succeeds, a verification link will arrive shortly.');}catch(err){setError(err instanceof Error?err.message:'Unable to request another link. Try again later.');}finally{resetCaptcha();setResendBusy(false);}}}>Resend verification email</button>
   <button className="login-back" type="button" onClick={()=>{setVerifying('');setNotice('');onSwitch();}}>Go to sign in</button>
  </> : otpRequired ? <>
   <form className="login-form" onSubmit={submitOtp}>
    <OtpInput name="emailCode" value={emailOtp} onChange={value=>{setError('');setEmailOtp(value);}} label="Email sign-in code" autoFocus status={error?'error':busy?'verifying':'idle'} errorMessage={error} disabled={busy} onResend={()=>void resendOtp()} resendIn={30} />
    {mfaRequired&&<div className="login-field"><label htmlFor="server-mfa">Authenticator or recovery code</label><input id="server-mfa" name="code" autoComplete="one-time-code" maxLength={40} required spellCheck={false} autoCapitalize="none" value={mfaCode} onChange={event=>setMfaCode(event.target.value)} /></div>}
    {captchaChallenge}
    <button className="login-primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Verify and sign in'}</button>
   </form>
   <button className="login-back" type="button" disabled={busy} onClick={cancelOtp}>Back to sign in</button>
  </> : <>
  <form ref={formRef} className="login-form" onSubmit={submit}>
   {register && <div className="login-field"><label htmlFor="server-name">Full name</label><input id="server-name" name="name" required minLength={2} maxLength={100} autoComplete="name" /></div>}
   <div className="login-field"><label htmlFor="server-email">Email address</label><input id="server-email" name="email" type="email" required maxLength={254} autoComplete="email" /></div>
   {!recover && <div className="login-field"><label htmlFor="server-password">Password</label><PasswordInput id="server-password" name="password" required minLength={register ? 8 : 1} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} />{register && <small>8–128 characters. Use a unique password.</small>}</div>}
   {register && <><div className="login-field"><label htmlFor="server-country">Country of residence</label><select id="server-country" name="country" value={country} onChange={e=>setCountry(e.target.value)}>{COUNTRIES.map(country => <option key={country}>{country}</option>)}</select></div>
    <SignupAddressFields country={country}/>
    <div className="login-field"><label htmlFor="server-referral">Referral code (optional)</label><input id="server-referral" name="referralCode" maxLength={36} autoComplete="off" spellCheck={false}/><small>Referral rewards are credited after the invited person's first verified deposit.</small></div>
    <div className="login-field"><label htmlFor="server-risk">Investment risk profile</label><select id="server-risk" name="risk" defaultValue="Balanced">{RISK_BLUEPRINTS.map(risk => <option key={risk.id}>{risk.id}</option>)}</select></div>
    <div className="login-field"><label htmlFor="server-monthly">Monthly investment target (USD)</label><input id="server-monthly" name="monthlyAmount" type="number" min="0" max="1000000" step="1" defaultValue="250" required /></div>
    <fieldset className="signup-legal" disabled={busy}><legend>Policies</legend><label><input type="checkbox" name="termsAccepted" required/><span>I agree to the <a href="#terms" target="_blank" rel="noopener noreferrer">Terms</a> and <a href="#funding-conditions" target="_blank" rel="noopener noreferrer">Funding Conditions</a>.</span></label><label><input type="checkbox" name="privacyAcknowledged" required/><span>I acknowledge the <a href="#privacy" target="_blank" rel="noopener noreferrer">Privacy Notice</a>.</span></label><label><input type="checkbox" name="riskAcknowledged" required/><span>I understand I could lose the full amount committed under the <a href="#risk" target="_blank" rel="noopener noreferrer">Risk Disclosure</a>.</span></label><label><input type="checkbox" name="adultConfirmed" required/><span>I am at least 18 and have legal capacity to agree.</span></label></fieldset></>}
   <button className="login-primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : recover ? (recoverVerify?'Send verification link':'Send reset link') : register ? 'Create account' : 'Log in'}</button>
  </form>
  {!recover&&<GoogleSignIn key={register?'signup':'login'} register={register} busy={busy} setBusy={setBusy} signupData={googleSignupData} getCaptcha={getCaptcha} resetCaptcha={resetCaptcha} onComplete={onComplete}/>}
  {(!recover||recoverVerify)&&captchaChallenge}
  {!register && <button className="login-back" type="button" disabled={busy} onClick={() => { setRecover(!recover); setRecoverVerify(false); setMfaRequired(false);setOtpRequired(false);pendingLogin.current=null; setError(''); setNotice(''); }}>{recover ? 'Return to password sign-in' : 'Forgot your password?'}</button>}
  <button className="login-back" type="button" disabled={busy} onClick={onSwitch}>{register ? 'Already registered? Sign in' : 'New to Invenmon? Create an account'}</button>
  </>}
  <button className="login-back" type="button" disabled={busy} onClick={onBack}>Back to website</button>
 </section></div></main></div>;
}
