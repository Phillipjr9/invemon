import { neon } from '@neondatabase/serverless';
import { randomBytes, randomUUID, createHash, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(derive);
export { randomUUID };
export const sha = value => createHash('sha256').update(value).digest('hex');
export const db = () => {
 if (!process.env.DATABASE_URL) throw new HttpError(503, 'Account services are not configured. The public site remains available.');
 return neon(process.env.DATABASE_URL);
};
export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const cookieName = () => process.env.NODE_ENV === 'production' ? '__Host-invemon-session' : 'invemon-session';
export function headers(res) {
 res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Content-Type','application/json; charset=utf-8');
}
export function guard(req, methods) {
 if (!methods.includes(req.method)) throw new HttpError(405, 'Method not allowed.');
 if (req.method !== 'GET') {
  const expected = process.env.APP_ORIGIN;
  if (!expected) throw new HttpError(503, 'APP_ORIGIN must be configured before account services can accept requests.');
  // APP_ORIGIN remains a single canonical URL for email and payment links.
  // Additional trusted browser origins must be explicitly configured, never inferred from Host.
  const configured = [expected, ...(process.env.ADDITIONAL_APP_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean)];
  let origins;
  try {
   origins = configured.map(value => {
    const parsed = new URL(value);
    if (!['https:', ...(process.env.NODE_ENV === 'production' ? [] : ['http:'])].includes(parsed.protocol) || parsed.username || parsed.password || parsed.origin !== value.replace(/\/$/, '')) throw new Error('Invalid origin');
    return parsed.origin;
   });
  } catch { throw new HttpError(503, 'Application origin configuration is invalid.'); }
  if (!origins.includes(req.headers.origin)) throw new HttpError(403, 'Request origin not allowed.');
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415,'Expected JSON.');
 }
}
export function body(req, maxBytes=16000) {
 let value;
 try { value = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { throw new HttpError(400, 'Invalid JSON.'); }
 if (!value || typeof value !== 'object' || Array.isArray(value) || Buffer.byteLength(JSON.stringify(value))>maxBytes) throw new HttpError(400, 'Invalid or oversized request.');
 return value;
}
export async function hashPassword(password) {
 if (typeof password !== 'string' || password.length<8 || password.length>128) throw new HttpError(400,'Use a password between 8 and 128 characters.');
 const salt=randomBytes(16).toString('hex');
 const hash=await scrypt(password,salt,64,{N:32768,maxmem:64*1024*1024});
 return `scrypt:${salt}:${hash.toString('hex')}`;
}
export async function checkPassword(password, stored) {
 if (typeof password!=='string' || password.length>128) return false;
 const [,salt,hex]=stored.split(':');
 const hash=await scrypt(password,salt,64,{N:32768,maxmem:64*1024*1024});
 const expected=Buffer.from(hex,'hex');return expected.length===hash.length && timingSafeEqual(hash,expected);
}
export function account(user) { return { ...user.profile, email:user.email, serverUserId:user.id, emailVerified:!!user.email_verified_at, mfaEnabled:!!user.mfa_secret }; }
export async function attachStaffAccess(user){
 if(!user)return user;
 try{const rows=await db()`SELECT active,permissions,revision FROM staff_access WHERE user_id=${user.id}`;user.staff_access=rows[0]||null;}
 catch(error){if(error.code!=='42P01')throw error;user.staff_access=null;} // Pre-022 installs retain only explicit environment roles.
 return user;
}
export async function session(req, required=true) {
 const token=String(req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName()+'='))?.slice(cookieName().length+1);
 if (!token || !/^[a-f0-9]{64}$/.test(token)) { if(required)throw new HttpError(401,'Sign in to continue.'); return null; }
 const rows=await db()`SELECT u.*, s.token_hash, s.mfa_verified FROM app_users u JOIN app_sessions s ON s.user_id=u.id WHERE s.token_hash=${sha(token)} AND s.expires_at>now() AND u.access_status='active' AND (u.mfa_secret IS NULL OR s.mfa_verified)`;
 if(!rows[0] && required)throw new HttpError(401,'Your session expired. Sign in again.');
 return await attachStaffAccess(rows[0] || null);
}
export async function issueSession(res, userId, mfaVerified=false) {
 const token=randomBytes(32).toString('hex');
 await db()`INSERT INTO app_sessions (token_hash,user_id,expires_at,mfa_verified) VALUES (${sha(token)},${userId},now()+interval '7 days',${mfaVerified})`;
 res.setHeader('Set-Cookie',`${cookieName()}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${process.env.NODE_ENV==='production'?'; Secure':''}`);
}
export function clearSession(res) { res.setHeader('Set-Cookie',`${cookieName()}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.NODE_ENV==='production'?'; Secure':''}`); }
export async function rateLimit(req, scope, limit=20) {
 // Vercel sets x-forwarded-for at its trusted ingress. Never accept a client
 // supplied IP from a custom reverse proxy without configuring that proxy.
 const ip=String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
 const key=sha(`${scope}:${ip}`);
 const rows=await db()`INSERT INTO app_rate_limits(key,hits,expires_at) VALUES (${key},1,now()+interval '15 minutes') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN app_rate_limits.expires_at<now() THEN 1 ELSE app_rate_limits.hits+1 END, expires_at=CASE WHEN app_rate_limits.expires_at<now() THEN now()+interval '15 minutes' ELSE app_rate_limits.expires_at END RETURNING hits`;
 if(rows[0].hits>limit)throw new HttpError(429,'Too many requests. Try again in 15 minutes.');
}
export async function audit(userId, action) { await db()`INSERT INTO security_events(id,user_id,action) VALUES (${randomUUID()},${userId},${action})`; }
export function fail(res,error) {
 if (!(error instanceof HttpError)) console.error('Account API failure', { name:error.name, code:error.code });
 res.status(error instanceof HttpError?error.status:500).json({error:error instanceof HttpError?error.message:'The service could not complete your request. Please try again.'});
}
export function addressProfile(input) {
 const flat=['addressLine1','addressLine2','addressCity','addressRegion','addressPostalCode'].some(key=>input[key]!==undefined);
 const raw=flat?{line1:input.addressLine1,line2:input.addressLine2,city:input.addressCity,region:input.addressRegion,postalCode:input.addressPostalCode,country:input.country}:input.address;
 if(raw===undefined||raw===null)return undefined;
 if(typeof raw!=='object'||Array.isArray(raw))throw new HttpError(400,'Enter a valid residential address.');
 const result={};
 for(const [key,max] of Object.entries({line1:200,line2:200,city:100,region:100,postalCode:32,country:80})){
  const value=raw[key]??'';if(typeof value!=='string'||value.length>max||/[\u0000-\u001f\u007f]/.test(value))throw new HttpError(400,'Enter a valid residential address within the field limits.');result[key]=value.trim();
 }
 if(!['line1','line2','city','region','postalCode'].some(key=>result[key]))return undefined;
 if(!result.line1||!result.city||!result.country)throw new HttpError(400,'Include a street address, city/town and country.');
 if(result.country!=='United States')throw new HttpError(400,'Residential addresses are currently supported for the United States only.');
 return result;
}
export function profile(input) {
 const name=String(input.name || '').trim();if(name.length<2||name.length>100)throw new HttpError(400,'Enter a name between 2 and 100 characters.');
 const monthly=Number(input.monthlyAmount ?? 250);
 if(!Number.isFinite(monthly)||monthly<0||monthly>1000000)throw new HttpError(400,'Monthly amount must be between 0 and 1,000,000 USD.');
 const risk=['Conservative','Balanced','Growth','Aggressive'].includes(input.risk)?input.risk:'Balanced';
 const address=addressProfile(input);
 return {...(address?{address}:{}),name,plan:'Free',risk,country:String(input.country || 'United States').slice(0,80),goal:String(input.goal || 'Long-term growth').slice(0,100),monthlyAmount:String(monthly)};
}
