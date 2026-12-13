import {randomInt} from 'node:crypto';
import {renderEmail} from './email-templates.mjs';
import {db,sha,HttpError,rateLimit} from './core.mjs';
import {emailConfigured} from './notifications.mjs';

const codePattern=/^\d{6}$/;
export async function sendLoginCode(req,user){
 if(!emailConfigured())throw new HttpError(503,'Email sign-in verification is unavailable. Contact support.');
 await rateLimit(req,`login-code-send-${user.id}`,5);
 await rateLimit({headers:{'x-forwarded-for':'login-code-email'}},`login-code-email-${sha(user.email)}`,8);
 const code=String(randomInt(100000,1000000)),digest=sha(`${user.id}:${code}`),sql=db();
 await sql`INSERT INTO email_login_codes(user_id,code_hash,attempts,expires_at,created_at)
  VALUES(${user.id},${digest},0,now()+interval '10 minutes',now())
  ON CONFLICT(user_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,attempts=0,expires_at=EXCLUDED.expires_at,created_at=now()`;
 let origin;
 try{origin=new URL(process.env.APP_ORIGIN).origin;}catch{throw new HttpError(503,'Email sign-in verification is unavailable. Contact support.');}
 try{
  const message=renderEmail('login_otp',{name:user.profile?.name,code},origin);
  const response=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(8000),headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':`login-otp-${digest}`},body:JSON.stringify({from:process.env.EMAIL_FROM,to:[user.email],...message,...(process.env.EMAIL_REPLY_TO?{reply_to:process.env.EMAIL_REPLY_TO}:{})})});
  if(!response.ok||!(await response.json()).id)throw new Error('provider_rejected');
 }catch{
  console.error('Login code email failed');
  throw new HttpError(503,'Unable to send a sign-in code right now. Please try again shortly.');
 }
}
export async function consumeLoginCode(req,user,value){
 if(!emailConfigured())throw new HttpError(503,'Email sign-in verification is unavailable. Contact support.');
 await rateLimit(req,`login-code-verify-${user.id}`,10);
 if(typeof value!=='string'||!codePattern.test(value))throw new HttpError(401,'Sign-in code is invalid, expired, or already used.');
 const sql=db(),digest=sha(`${user.id}:${value}`);
 const rows=await sql`DELETE FROM email_login_codes WHERE user_id=${user.id} AND code_hash=${digest} AND expires_at>now() AND attempts<5 RETURNING user_id`;
 if(rows.length)return;
 await sql`UPDATE email_login_codes SET attempts=attempts+1 WHERE user_id=${user.id} AND expires_at>now() AND attempts<5`;
 throw new HttpError(401,'Sign-in code is invalid, expired, or already used.');
}
