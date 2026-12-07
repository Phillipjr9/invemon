import {HttpError} from './core.mjs';

// Explicit rollout: never treat a partial or invalid configuration as protected.
export function turnstileConfig() {
 const enabled=process.env.TURNSTILE_ENABLED;
 if(!enabled || enabled==='false')return {status:'disabled'};
 if(enabled!=='true')return {status:'unavailable'};
 const siteKey=process.env.TURNSTILE_SITE_KEY?.trim(),secret=process.env.TURNSTILE_SECRET_KEY?.trim();
 if(!siteKey||!secret)return {status:'unavailable'};
 return {status:'enabled',siteKey};
}
export async function verifyTurnstile(req,token) {
 const config=turnstileConfig();
 if(config.status==='disabled')return;
 if(config.status!=='enabled')throw new HttpError(503,'Bot verification is temporarily unavailable. Please try again later.');
 if(typeof token!=='string'||!token||token.length>2048)throw new HttpError(400,'Complete the bot verification and try again.');
 let response,result;
 try {
  response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({secret:process.env.TURNSTILE_SECRET_KEY.trim(),response:token}),signal:AbortSignal.timeout(5000)
  });
  if(!response.ok)throw new Error('Verification unavailable');
  result=await response.json();
 } catch {throw new HttpError(503,'Bot verification is temporarily unavailable. Please try again later.');}
 // guard() has already validated Origin against the configured trusted origins.
 let hostname;try{hostname=new URL(req.headers.origin).hostname;}catch{throw new HttpError(403,'Request origin not allowed.');}
 if(result?.success!==true||result.action!=='auth'||result.hostname!==hostname)throw new HttpError(400,'Bot verification failed or expired. Please try again.');
}
