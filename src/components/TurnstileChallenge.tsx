import {forwardRef,useEffect,useImperativeHandle,useRef,useState} from 'react';

type TurnstileApi={render:(element:HTMLElement,options:Record<string,unknown>)=>string;remove:(id:string)=>void;reset:(id:string)=>void};
declare global {interface Window {turnstile?:TurnstileApi}}
export type ChallengeHandle={reset:()=>void};
let loading:Promise<void>|undefined;
function loadTurnstile(){
 if(window.turnstile)return Promise.resolve();
 if(!loading)loading=new Promise<void>((resolve,reject)=>{
  const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.defer=true;
  script.onload=()=>window.turnstile?resolve():reject(new Error('Bot verification could not initialize.'));
  script.onerror=()=>reject(new Error('Bot verification could not load. Check your connection or browser settings.'));
  document.head.appendChild(script);
 }).catch(error=>{loading=undefined;throw error;});
 return loading;
}
type Props={siteKey:string;onToken:(token:string)=>void};
export default forwardRef<ChallengeHandle,Props>(function TurnstileChallenge({siteKey,onToken},ref){
 const target=useRef<HTMLDivElement>(null),widget=useRef<string|undefined>(undefined),callback=useRef(onToken);
 callback.current=onToken;
 const [error,setError]=useState('');
 useImperativeHandle(ref,()=>({reset(){callback.current('');if(widget.current&&window.turnstile)window.turnstile.reset(widget.current);}}),[]);
 useEffect(()=>{
  let active=true;
  loadTurnstile().then(()=>{
   if(!active||!target.current||!window.turnstile)return;
   widget.current=window.turnstile.render(target.current,{sitekey:siteKey,action:'auth','response-field':false,
    callback:(token:string)=>{setError('');callback.current(token);},
    'expired-callback':()=>{callback.current('');setError('Verification expired. Please complete it again.');},
    'error-callback':()=>{callback.current('');setError('Bot verification failed to load. Please try again.');}
   });
  }).catch(err=>{if(active)setError(err instanceof Error?err.message:'Bot verification unavailable.');});
  return()=>{active=false;if(widget.current&&window.turnstile)window.turnstile.remove(widget.current);widget.current=undefined;callback.current('');};
 },[siteKey]);
 return <div className="login-field"><div ref={target}/>{error&&<p role="alert">{error} Reload the page to retry.</p>}<small>Bot verification is provided by Cloudflare and is required for sign-in and sign-up.</small></div>;
});
