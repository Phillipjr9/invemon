import {turnstileConfig,verifyTurnstile} from '../turnstile.mjs';
import {googleConfigured,googleChallenge,googleAuthenticate} from '../google-auth.mjs';
import {promotionRegistration,promotionOverview,createPromotionCode} from '../promotions.mjs';
import {adminRole,adminPermissions} from '../admin-roles.mjs';
import {requireLegalAcceptance,legalAcceptanceQueries,policyStatus,acceptCurrentPolicy} from '../legal.mjs';
import { consumeSecondFactor, mfaConfigured } from '../mfa.mjs';
import { requestAccountLink, consumeAccountLink } from '../account-links.mjs';
import { sendLoginCode, consumeLoginCode } from '../login-otp.mjs';
import { emailConfigured, notificationInsert, notificationBucket, tryNotify, attemptUserNotifications, attemptSignupNotifications } from '../notifications.mjs';
import { attachStaffAccess, db, body, guard, headers, session, account as baseAccount, profile, hashPassword, checkPassword, issueSession, clearSession, rateLimit, audit, sha, randomUUID, HttpError, fail } from '../core.mjs';
const account=user=>({...baseAccount(user),adminRole:adminRole(user),adminPermissions:adminPermissions(user)});
export default async function handler(req,res) {
 headers(res);
 try {
  guard(req,['GET','POST']);
  if(req.method==='GET') { if(req.query?.view==='promotions'){const user=await session(req);await rateLimit(req,`promotions-${user.id}`,60);return res.status(200).json(await promotionOverview(db(),user));} const user=await session(req,false);return res.status(200).json({account:user?account(user):null,capabilities:{emailDelivery:emailConfigured(),mfa:mfaConfigured(),googleAuth:googleConfigured(),turnstile:turnstileConfig()}}); }
  const input=body(req);const action=input.action;
  await rateLimit(req,action==='login'||action==='register'?'auth':'account',action==='login'||action==='register'?15:60);
  if(action==='login'||action==='register'||action==='google-challenge'||action==='request-verification-email')await verifyTurnstile(req,input.turnstileToken);
  if(action==='google-challenge')return res.status(200).json(await googleChallenge(req,res));
  if(action==='google-auth')return res.status(200).json(await googleAuthenticate(req,res,input));
  if(action==='request-verification-email') { await requestAccountLink(req,'verify',input.email); return res.status(200).json({ok:true,message:'If an eligible account exists and delivery succeeds, a verification link will arrive shortly.'}); }
  if(action==='request-reset') { await requestAccountLink(req,'reset',input.email); return res.status(200).json({ok:true,message:'If an eligible account exists and delivery succeeds, a reset link will arrive shortly.'}); }
  if(action==='reset-password' || action==='verify-email') { const result=await consumeAccountLink(action==='reset-password'?'reset':'verify',input.token,input.password,res);return res.status(200).json(result); }
  if(action==='register') {
   requireLegalAcceptance(input);
   const email=String(input.email || '').trim().toLowerCase();if(email.length>254||!/^\S+@\S+\.\S+$/.test(email))throw new HttpError(400,'Enter a valid email address.');
   const data=profile(input), passwordHash=await hashPassword(input.password), id=randomUUID();
   try { const sql=db(); await sql.transaction([sql`INSERT INTO app_users(id,email,password_hash,profile) VALUES (${id},${email},${passwordHash},${JSON.stringify(data)}::jsonb)`,...legalAcceptanceQueries(sql,id),promotionRegistration(sql,id,input),notificationInsert(sql,id,'welcome',{name:data.name},`welcome:${id}`)]);} catch(error){if(error.code==='23505')throw new HttpError(409,'Unable to create this account. Try signing in instead.');if(error.code==='22023')throw new HttpError(400,'Referral code is invalid or the referral program is unavailable.');throw error;}
   const requiresVerification=emailConfigured();
   if(!requiresVerification)await issueSession(res,id);
   await audit(id,'account.created');await attemptUserNotifications(id);
   // The signup trigger durably recorded a job; delivery failure cannot fail registration.
   await attemptSignupNotifications();
   // Account creation is already committed: email delivery must not turn it into
   // an apparent failed signup. Profile retains the rate-limited resend action.
   if(requiresVerification) {
    try { await requestAccountLink(req,'verify',email,{id,email,email_verified_at:null}); }
    catch { console.error('Signup verification email request failed'); }
   }
   return res.status(201).json({requiresVerification,account:{...data,email,serverUserId:id,emailVerified:false,adminRole:null}});
  }
  if(action==='login') {
   const email=String(input.email || '').trim().toLowerCase();
   // Shared quota across source IPs, including unknown accounts. Do not reset on success.
   await rateLimit({headers:{'x-forwarded-for':'login-account'}},`login-email-${sha(email)}`,30);
   const users=await db()`SELECT * FROM app_users WHERE email=${email}`;
   // Equivalent expensive derivation for unknown users prevents a timing shortcut.
   const valid=await checkPassword(input.password,users[0]?.password_hash || `scrypt:${'0'.repeat(32)}:${'0'.repeat(128)}`);
   if(!users[0]||!valid||users[0].access_status!=='active')throw new HttpError(401,'Email or password not recognized.');
   if(!users[0].email_verified_at)throw new HttpError(403,'Please verify your email address before signing in. Check your inbox for the verification link.');
   if(!input.emailCode){
    await sendLoginCode(req,users[0]);
    return res.status(200).json({emailOtpRequired:true,mfaRequired:Boolean(users[0].mfa_secret)});
   }
   await consumeLoginCode(req,users[0],input.emailCode);
   if(users[0].mfa_secret)await consumeSecondFactor(users[0],input.code);
   await issueSession(res,users[0].id,Boolean(users[0].mfa_secret));await audit(users[0].id,'session.created');
   await tryNotify(users[0].id,'sign_in',{name:users[0].profile.name},notificationBucket('sign_in',users[0].id));await attemptUserNotifications(users[0].id);
   return res.status(200).json({account:account(await attachStaffAccess(users[0]))});
  }
  if(action==='logout') { const current=await session(req,false); if(current) await db()`DELETE FROM app_sessions WHERE token_hash=${current.token_hash}`; clearSession(res); return res.status(200).json({ok:true}); }
  const user=await session(req);
  if(action==='promotion-code')return res.status(200).json(await createPromotionCode(db(),user));
  if(action==='policy-status')return res.status(200).json(await policyStatus(db(),user.id));
  if(action==='accept-policies')return res.status(200).json(await acceptCurrentPolicy(db(),user.id,input));
  if(action==='request-verification') { await requestAccountLink(req,'verify',user.email,user);return res.status(200).json({ok:true}); }
  if(action==='logout-all') {await db()`DELETE FROM app_sessions WHERE user_id=${user.id}`;clearSession(res);return res.status(200).json({ok:true});}
  if(action==='security-overview') {
   const sql=db();
   const sessions=await sql`SELECT token_hash,created_at,expires_at,(token_hash=${user.token_hash}) AS current, count(*) OVER()::integer AS total FROM app_sessions WHERE user_id=${user.id} AND expires_at>now() ORDER BY created_at DESC LIMIT 20`;
   const events=await sql`SELECT action,created_at FROM security_events WHERE user_id=${user.id} ORDER BY created_at DESC LIMIT 50`;
   return res.status(200).json({sessions:sessions.map(({total,token_hash,...entry})=>({...entry,id:sha(`manage-session:${token_hash}`)})),sessionCount:sessions[0]?.total||0,events});
  }
  if(action==='revoke-session') {
   if(typeof input.sessionId!=='string'||! /^[a-f0-9]{64}$/.test(input.sessionId))throw new HttpError(400,'Invalid session identifier.');
   const sql=db();const active=await sql`SELECT token_hash FROM app_sessions WHERE user_id=${user.id} AND expires_at>now()`;
   const target=active.find(entry=>sha(`manage-session:${entry.token_hash}`)===input.sessionId);
   if(!target)throw new HttpError(404,'Session not found or already expired.');
   await sql`DELETE FROM app_sessions WHERE user_id=${user.id} AND token_hash=${target.token_hash}`;
   await audit(user.id,'session.revoked');
   const signedOut=target.token_hash===user.token_hash;if(signedOut)clearSession(res);
   return res.status(200).json({ok:true,signedOut});
  }
  if(action==='profile') {const data=profile({...input,...(input.address===undefined?{address:user.profile.address}:{})});await db()`UPDATE app_users SET profile=${JSON.stringify(data)}::jsonb WHERE id=${user.id}`;await audit(user.id,'profile.updated');return res.status(200).json({account:account({...user,profile:data})});}
  if(action==='password' || action==='delete') {
   if(action==='delete'&&!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Current password not recognized.');
   if(action==='delete') {
    try { await db()`DELETE FROM app_users WHERE id=${user.id}`; }
    catch(error) { if(error.code==='23503')throw new HttpError(409,'This account has records that must be retained and cannot be deleted automatically. Contact support for an account closure review.');throw error; }
    clearSession(res);return res.status(200).json({ok:true});
   }
   const hash=await hashPassword(input.password);const sql=db();
   await sql.transaction([sql`UPDATE app_users SET password_hash=${hash} WHERE id=${user.id}`,sql`DELETE FROM app_sessions WHERE user_id=${user.id}`,sql`DELETE FROM account_action_tokens WHERE user_id=${user.id} AND purpose='reset'`,notificationInsert(sql,user.id,'password_changed',{name:user.profile.name})]);
   await attemptUserNotifications(user.id);
   clearSession(res);return res.status(200).json({ok:true});
  }
  if(action==='support') {
   const subject=String(input.subject||'').trim(), message=String(input.message||'').trim();
   if(subject.length<3||subject.length>120||message.length<10||message.length>4000)throw new HttpError(400,'Use a subject of 3–120 characters and a message of 10–4,000 characters.');
   const id=randomUUID(),sql=db();await sql.transaction([sql`INSERT INTO support_requests(id,user_id,subject,message) VALUES (${id},${user.id},${subject},${message})`,notificationInsert(sql,user.id,'support_received',{name:user.profile.name,reference:id},notificationBucket('support_received',user.id))]);
   await attemptUserNotifications(user.id);
   return res.status(201).json({id,status:'open',emailStatus:'Check Email notifications for the acknowledgment status; delivery depends on your preferences and provider configuration.'});
  }
  if(action==='export') {
   const legalAcceptance=await db()`SELECT policy_version,policy_digest,terms_accepted,privacy_acknowledged,risk_acknowledged,adult_confirmed,source,accepted_at FROM account_legal_acceptances WHERE user_id=${user.id}`;
   const workspace=await db()`SELECT revision,snapshot,updated_at FROM activity_workspaces WHERE user_id=${user.id}`;
   let paperTradingAccount=[];
   try{paperTradingAccount=await db()`SELECT revision,account,updated_at FROM paper_trading_accounts WHERE user_id=${user.id}`;}catch(error){if(error.code!=='42P01')throw error;}
   const events=await db()`SELECT action,created_at FROM security_events WHERE user_id=${user.id} ORDER BY created_at DESC LIMIT 1000`;
   const tickets=await db()`SELECT id,subject,message,status,created_at FROM support_requests WHERE user_id=${user.id}`;
   const emails=await db()`SELECT type,status,created_at,accepted_at FROM email_outbox WHERE user_id=${user.id} ORDER BY created_at DESC LIMIT 1000`;
   const supportMessages=await db()`SELECT m.id,m.request_id,m.actor_role,m.message,m.created_at FROM support_messages m JOIN support_requests r ON r.id=m.request_id WHERE r.user_id=${user.id} AND m.visibility='public' ORDER BY m.created_at DESC LIMIT 1000`;
   const preferences=await db()`SELECT sign_in,support_received,workspace_saved FROM email_preferences WHERE user_id=${user.id}`;
   const policyHistory=await db()`SELECT policy_version,policy_digest,accepted_at,source FROM account_policy_acceptances WHERE user_id=${user.id} ORDER BY accepted_at DESC`;
   const investmentPortfolios=await db()`SELECT id,label,strategy,status,created_at,updated_at FROM investment_portfolios WHERE user_id=${user.id} ORDER BY created_at DESC,id DESC LIMIT 1000`;
   const secureThreads=await db()`SELECT id,subject,status,created_at,updated_at FROM communication_threads WHERE user_id=${user.id} ORDER BY created_at DESC,id DESC LIMIT 1000`;
   const secureMessages=await db()`SELECT m.id,m.thread_id,m.actor_role,m.message,m.created_at FROM communication_messages m JOIN communication_threads t ON t.id=m.thread_id WHERE t.user_id=${user.id} AND m.visibility='public' ORDER BY m.created_at DESC,m.id DESC LIMIT 1000`;
   const accountNotices=await db()`SELECT id,title,body,active,created_at FROM customer_notices WHERE user_id=${user.id} ORDER BY created_at DESC,id DESC LIMIT 1000`;
   return res.status(200).json({secureThreads,secureMessages,accountNotices,investmentPortfolios,policyHistory,legalAcceptance:legalAcceptance[0]||null,supportMessages,emailHistory:emails,emailPreferences:preferences[0]||null,account:account(user),workspace:workspace[0]||null,paperTradingAccount:paperTradingAccount[0]||null,events,tickets,notice:'Account profile, support, security, and simulated paper-trading data. Paper trading is not money, holdings, or an execution record. This export is not a tax statement.'});
  }
  throw new HttpError(400,'Unsupported action. Live transfers and trading are not enabled.');
 } catch(error){return fail(res,error);}
}
