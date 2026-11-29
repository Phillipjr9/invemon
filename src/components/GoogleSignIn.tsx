import {useEffect,useRef,useState} from 'react';
import {api,accountAction} from '../services/api';
import type {InvestmentAccount} from './Dialogs';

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
type Props={register:boolean;busy:boolean;setBusy:(busy:boolean)=>void;signupData:()=>Record<string,unknown>;onComplete:(account:InvestmentAccount)=>void};
export default function GoogleSignIn({register,busy,setBusy,signupData,onComplete}:Props){
 const [enabled,setEnabled]=useState(false),[started,setStarted]=useState(false),[error,setError]=useState(''),[credential,setCredential]=useState(''),[code,setCode]=useState('');
 const target=useRef<HTMLDivElement>(null),active=useRef(true),inFlight=useRef(false);
 const latest=useRef({register,signupData,onComplete,setBusy,busy});latest.current={register,signupData,onComplete,setBusy,busy};
 useEffect(()=>{active.current=true;api<{capabilities?:{googleAuth?:boolean}}>('account').then(r=>{if(active.current)setEnabled(Boolean(r.capabilities?.googleAuth));}).catch(()=>{});return()=>{active.current=false;};},[]);
 async function authenticate(token:string,factor=''){
  if(!active.current||inFlight.current||latest.current.busy)return;
  inFlight.current=true;latest.current.setBusy(true);setError('');
  try{
   const data=latest.current.register?latest.current.signupData():{};
   const result=await accountAction('google-auth',{...data,mode:latest.current.register?'signup':'login',credential:token,code:factor});
   if(!active.current)return;
   if(result.mfaRequired){setCredential(token);return;}
   if(!result.account)throw new Error('Google sign-in did not return an account.');
   setCredential('');setCode('');latest.current.onComplete(result.account);
  }catch(err){if(active.current)setError(err instanceof Error?err.message:'Google sign-in failed.');}
  finally{inFlight.current=false;latest.current.setBusy(false);}
 }
 async function start(){
  if(busy||inFlight.current)return;
  setError('');setCredential('');setCode('');setBusy(true);
  try{
   if(register)signupData();
   const challenge=await api<{clientId:string;nonce:string}>('account','POST',{action:'google-challenge'});
   await loadGoogle();if(!active.current)return;
   if(!window.google||!target.current)throw new Error('Google sign-in is unavailable.');
   target.current.replaceChildren();
   window.google.accounts.id.initialize({client_id:challenge.clientId,nonce:challenge.nonce,auto_select:false,callback:r=>{void authenticate(r.credential);}});
   window.google.accounts.id.renderButton(target.current,{type:'standard',theme:'outline',size:'large',text:register?'signup_with':'signin_with',width:300});setStarted(true);
  }catch(err){if(active.current)setError(err instanceof Error?err.message:'Google sign-in could not start.');}
  finally{setBusy(false);}
 }
 return <section aria-label="Google authentication" style={{marginTop:24,display:'grid',gap:12}}>
  <button type="button" className="login-primary" disabled={busy||!enabled} onClick={()=>void start()}>{started?'Restart Google sign-in':'Continue with Google'}</button>
  {!enabled&&<small>Google sign-in is not currently available. Use email and password.</small>}
  {register&&enabled&&<small>Google signup requires the same account-policy acknowledgements above. No password is required for Google signup.</small>}
  <div ref={target} hidden={busy||Boolean(credential)} />
  {credential&&<form onSubmit={event=>{event.preventDefault();void authenticate(credential,code);}}><label className="login-field">Authenticator or recovery code<input aria-label="Google sign-in authenticator or recovery code" value={code} onChange={event=>setCode(event.target.value)} required autoComplete="one-time-code" maxLength={40}/></label><button className="login-primary" disabled={busy} type="submit">Verify and sign in</button></form>}
  {error&&<p role="alert" className="login-alert is-error">{error}</p>}
 </section>;
}
