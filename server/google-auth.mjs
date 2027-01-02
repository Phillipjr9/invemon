import {randomBytes} from 'node:crypto';
import {promotionRegistration} from './promotions.mjs';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {db,sha,HttpError,hashPassword,profile,randomUUID,issueSession,audit,attachStaffAccess,account,rateLimit} from './core.mjs';
import {requireLegalAcceptance,legalAcceptanceQueries} from './legal.mjs';
import {notificationInsert,attemptUserNotifications,attemptSignupNotifications,tryNotify,notificationBucket} from './notifications.mjs';
import {adminRole,adminPermissions} from './admin-roles.mjs';
import {sendLoginCode,consumeLoginCode} from './login-otp.mjs';
const keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export const googleConfigured=()=>Boolean(process.env.GOOGLE_CLIENT_ID?.endsWith('.apps.googleusercontent.com'));
const cookieName=()=>process.env.NODE_ENV==='production'?'__Host-invemon-google':'invemon-google';
const cookie=(value,maxAge)=>`${cookieName()}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.NODE_ENV==='production'?'; Secure':''}`;
export async function googleChallenge(req,res){
 if(!googleConfigured())throw new HttpError(503,'Google sign-in is not configured yet. Use email and password.');
 await rateLimit(req,'google-challenge',15);
 const secret=randomBytes(32).toString('hex'),nonce=randomBytes(32).toString('hex'),sql=db();
 await sql`DELETE FROM google_auth_challenges WHERE expires_at<now()`;
 await sql`INSERT INTO google_auth_challenges(challenge_hash,nonce_hash,expires_at) VALUES(${sha(secret)},${sha(nonce)},now()+interval '10 minutes')`;
 res.setHeader('Set-Cookie',cookie(secret,600));
 return {clientId:process.env.GOOGLE_CLIENT_ID,nonce};
}
export async function googleAuthenticate(req,res,input){
 if(!googleConfigured())throw new HttpError(503,'Google sign-in is not configured yet. Use email and password.');
 await rateLimit(req,'google-auth',15);
 const secret=String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName()+'='))?.slice(cookieName().length+1);
 if(!secret||!/^[a-f0-9]{64}$/.test(secret)||typeof input.credential!=='string'||input.credential.length>8000)throw new HttpError(401,'Restart Google sign-in.');
 const sql=db(),challenges=await sql`SELECT nonce_hash FROM google_auth_challenges WHERE challenge_hash=${sha(secret)} AND expires_at>now()`;
 if(!challenges.length)throw new HttpError(401,'Google sign-in expired. Please start again.');
 let claims;
 try{({payload:claims}=await jwtVerify(input.credential,keys,{issuer:['https://accounts.google.com','accounts.google.com'],audience:process.env.GOOGLE_CLIENT_ID,algorithms:['RS256'],maxTokenAge:'10 minutes',requiredClaims:['sub','email','email_verified','nonce','iat','exp']}));}
 catch{throw new HttpError(401,'Google identity could not be verified. Please start again.');}
 if((claims.azp&&claims.azp!==process.env.GOOGLE_CLIENT_ID)||claims.email_verified!==true||typeof claims.nonce!=='string'||sha(claims.nonce)!==challenges[0].nonce_hash||typeof claims.sub!=='string'||(!claims.sub.length||claims.sub.length>255)||typeof claims.email!=='string'||!/^\S+@\S+\.\S+$/.test(claims.email)||claims.email.length>254)throw new HttpError(401,'Google identity could not be verified.');
 const email=claims.email.toLowerCase();
 let [user]=await sql`SELECT u.* FROM app_users u JOIN google_identities g ON g.user_id=u.id WHERE g.subject=${claims.sub}`;
 if(user){
  if(user.access_status!=='active')throw new HttpError(401,'This account is unavailable. Contact support.');
  if(!input.emailCode){await sendLoginCode(req,user);return {emailOtpRequired:true,email:user.email};}
  await consumeLoginCode(req,user,input.emailCode);
 }else{
  if(input.mode!=='signup')throw new HttpError(409,'No linked Google account exists. Choose Create account, or sign in with your existing password.');
  requireLegalAcceptance(input);
  const existing=await sql`SELECT id FROM app_users WHERE email=${email}`;
  if(existing.length)throw new HttpError(409,'An account already uses this email. Sign in with your existing password. Google accounts are not linked automatically.');
 }
 if(!user){
  const id=randomUUID(),data=profile({...input,name:input.name||claims.name}),passwordHash=await hashPassword(randomBytes(48).toString('hex'));
  try{await sql.transaction([
   sql`INSERT INTO app_users(id,email,password_hash,profile,email_verified_at) VALUES(${id},${email},${passwordHash},${JSON.stringify(data)}::jsonb,now())`,
   sql`INSERT INTO google_identities(subject,user_id) VALUES(${claims.sub},${id})`,
   ...legalAcceptanceQueries(sql,id),promotionRegistration(sql,id,input),notificationInsert(sql,id,'welcome',{name:data.name},`welcome:${id}`)
  ]);}catch(error){if(error.code==='23505')throw new HttpError(409,'This account already exists. Start sign-in again.');if(error.code==='22023')throw new HttpError(400,'Referral code is invalid or the referral program is unavailable.');throw error;}
  [user]=await sql`SELECT * FROM app_users WHERE id=${id}`;
  await audit(id,'account.created.google');
  await attemptSignupNotifications();
  // Google verifies the address, but all account sign-ins still use the same email-code screen.
  await sendLoginCode(req,user);
  return {emailOtpRequired:true,email:user.email};
 }
 const consumed=await sql`DELETE FROM google_auth_challenges WHERE challenge_hash=${sha(secret)} AND expires_at>now() RETURNING challenge_hash`;
 if(!consumed.length)throw new HttpError(401,'Google sign-in already used or expired. Start again.');
 await issueSession(res,user.id,true);await audit(user.id,'session.created.google');
 await tryNotify(user.id,'sign_in',{name:user.profile.name},notificationBucket('sign_in',user.id));await attemptUserNotifications(user.id);
 user=await attachStaffAccess(user);
 return {account:{...account(user),adminRole:adminRole(user),adminPermissions:adminPermissions(user)}};
}
