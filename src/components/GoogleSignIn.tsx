import {useEffect,useRef,useState} from 'react';
import {api,accountAction} from '../services/api';
import type {InvestmentAccount} from './Dialogs';
import './GoogleSignIn.css';

type GoogleApi={accounts:{id:{initialize:(options:{client_id:string;nonce:string;callback:(response:{credential:string})=>void;auto_select:boolean})=>void;renderButton:(element:HTMLElement,options:Record<string,unknown>)=>void}}};
declare global {interface Window {google?:GoogleApi}}
let googleScript:Promise<void>|undefined;
function loadGoogle(){
 if(window.google?.accounts?.id)return Promise.resolve();
 if(!googleScript)googleScript=new Promise<void>((resolve,reject)=>{
  const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;script.defer=true;
  script.onload=()=>{if(window.google?.accounts?.id)resolve();else{script.remove();googleScript=undefined;reject(new Error('Google sign-in could not initialize. Use email and password.'));}};script.onerror=()=>{script.remove();googleScript=undefined;reject(new Error('Google could not load. Use email and password or try again.'));};document.head.appendChild(script);
 });return googleScript;
}
type Props={register:boolean;busy:boolean;setBusy:(busy:boolean)=>void;signupData:()=>Record<string,unknown>;getCaptcha:()=>string|undefined;resetCaptcha:()=>void;onComplete:(account:InvestmentAccount)=>void};
export default function GoogleSignIn({register,busy,setBusy,signupData,getCaptcha,resetCaptcha,onComplete}:Props){
 const [enabled,setEnabled]=useState(false),[started,setStarted]=useState(false),[error,setError]=useState(''),[credential,setCredential]=useState(''),[emailCode,setEmailCode]=useState(''),[emailForCode,setEmailForCode]=useState('');
 const target=useRef<HTMLDivElement>(null),active=useRef(true),inFlight=useRef(false);
 const latest=useRef({register,signupData,onComplete,setBusy,busy});latest.current={register,signupData,onComplete,setBusy,busy};
 useEffect(()=>{active.current=true;api<{capabilities?:{googleAuth?:boolean}}>('account').then(r=>{if(active.current)setEnabled(Boolean(r.capabilities?.googleAuth));}).catch(()=>{});return()=>{active.current=false;};},[]);
 async function authenticate(token:string,code=''){
  if(!active.current||inFlight.current||latest.current.busy)return;
  inFlight.current=true;latest.current.setBusy(true);setError('');
  try{
   const data=latest.current.register?latest.current.signupData():{};
   const result=await accountAction('google-auth',{...data,mode:latest.current.register?'signup':'login',credential:token,emailCode:code});
   if(!active.current)return;
   if(result.emailOtpRequired){setCredential(token);setEmailForCode(String(result.email||''));setEmailCode('');return;}
   if(!result.account)throw new Error('Google sign-in did not return an account.');
   setCredential('');setEmailCode('');setEmailForCode('');latest.current.onComplete(result.account);
  }catch(err){if(active.current)setError(err instanceof Error?err.message:'Google sign-in failed.');}
  finally{inFlight.current=false;latest.current.setBusy(false);}
 }
 async function start(){
  if(busy||inFlight.current)return;
  setError('');setCredential('');setEmailCode('');setEmailForCode('');setBusy(true);
  try{
   if(register)signupData();
   const turnstileToken=getCaptcha();
   let challenge:{clientId:string;nonce:string};
   try{challenge=await api<{clientId:string;nonce:string}>('account','POST',{action:'google-challenge',turnstileToken});}finally{resetCaptcha();}
   await loadGoogle();if(!active.current)return;
   if(!window.google||!target.current)throw new Error('Google sign-in is unavailable.');
   target.current.replaceChildren();
   window.google.accounts.id.initialize({client_id:challenge.clientId,nonce:challenge.nonce,auto_select:false,callback:r=>{void authenticate(r.credential);}});
   window.google.accounts.id.renderButton(target.current,{type:'standard',theme:'outline',size:'large',text:register?'signup_with':'signin_with',width:300});setStarted(true);
  }catch(err){if(active.current)setError(err instanceof Error?err.message:'Google sign-in could not start.');}
  finally{setBusy(false);}
 }
 return <section aria-label="Google authentication" style={{marginTop:24,display:'grid',gap:12}}>
  {!credential&&(!started||error)&&<button type="button" className="login-provider google-auth-button" disabled={busy||!enabled} onClick={()=>void start()}>
   <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8Z" />
    <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5.1L1.3 17.2C3.3 21.2 7.3 24 12 24Z" />
    <path fill="#FBBC05" d="M5.2 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3L1.3 6.8C.5 8.4 0 10.1 0 12s.5 3.6 1.3 5.2l3.9-2.9Z" />
    <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.8 1.3 6.8l3.9 2.9c.9-2.9 3.6-5 6.8-5Z" />
   </svg>
   {started?'Restart Google sign-in':'Continue with Google'}
  </button>}
  {!enabled&&<small>Google sign-in is not currently available. Use email and password.</small>}
  {register&&enabled&&<small>Google signup requires the same account-policy acknowledgements above. No password is required for Google signup.</small>}
  <div ref={target} hidden={busy||Boolean(credential)||Boolean(error)} />
  {credential&&<><form className="login-form" onSubmit={event=>{event.preventDefault();void authenticate(credential,emailCode);}}><p className="login-lede">Enter the 6-digit code sent to <strong>{emailForCode}</strong>.</p><div className="login-field server-email-code-field"><label htmlFor="google-email-code">6-digit email verification code</label><input id="google-email-code" className="server-email-code" type="text" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" maxLength={6} required placeholder="Enter code" value={emailCode} onChange={event=>setEmailCode(event.target.value.replace(/\D/g,'').slice(0,6))}/></div><button className="login-primary" disabled={busy} type="submit">Verify and sign in</button></form><button type="button" className="login-back server-resend-code" disabled={busy} onClick={()=>void authenticate(credential)}>Resend email code</button></>}
  {error&&<p role="alert" className="login-alert is-error">{error}</p>}
 </section>;
}
