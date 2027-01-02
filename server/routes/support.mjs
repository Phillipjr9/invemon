import {attemptUserNotifications} from '../notifications.mjs';
import {adminRole,adminPermissions,isAuthenticatedSuperAdmin} from '../admin-roles.mjs';
import { db, headers, guard, session, body, HttpError, fail, rateLimit, randomUUID, checkPassword } from '../core.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isSupportAgent(user) {
 // Support conversations are restricted to verified-email Admin/Super Admin email-code sessions.
 // A separate environment allowlist must never grant support-agent access.
 const role=adminRole(user);
 return Boolean(user.email_verified_at && user.mfa_verified && (role==='super_admin'||role==='admin'&&adminPermissions(user).includes('customers')));
}
export default async function handler(req,res) {
 headers(res);
 try {
  guard(req,['GET','POST']); const user=await session(req), staff=isSupportAgent(user), sql=db();
  const scoped=staff&&adminRole(user)==='admin';
  // Reads poll independently of write limits so a long conversation cannot block replies.
  await rateLimit(req,`${req.method==='GET'?(req.query?.view==='message-alerts'?'support-alerts':'support-read'):'support-write'}:${user.id}`,req.method==='GET'?300:30);
  if(req.method==='GET') {
   if(req.query?.view==='message-alerts') {
    // Only identifiers and timestamps are needed for the in-page indicator.
    // An admin sees customer messages only within the same scope as the inbox;
    // a customer sees only public team replies on their own conversations.
    const clock=await sql`SELECT clock_timestamp()::text AS server_time`;
    const events=staff?await sql`SELECT event_id,created_at FROM (
     SELECT 'request:'||r.id::text AS event_id,r.created_at FROM support_requests r
      WHERE NOT ${scoped} OR admin_owns_customer(${user.id}::uuid,r.user_id)
     UNION ALL
     SELECT 'message:'||m.id::text,m.created_at FROM support_messages m JOIN support_requests r ON r.id=m.request_id
      WHERE m.actor_role='customer' AND m.visibility='public' AND (NOT ${scoped} OR admin_owns_customer(${user.id}::uuid,r.user_id))
    ) incoming ORDER BY created_at DESC,event_id DESC LIMIT 100`:
    await sql`SELECT 'message:'||m.id::text AS event_id,m.created_at FROM support_messages m JOIN support_requests r ON r.id=m.request_id
     WHERE r.user_id=${user.id} AND m.actor_role='staff' AND m.visibility='public'
     ORDER BY m.created_at DESC,m.id DESC LIMIT 100`;
    return res.status(200).json({events,serverTime:clock[0].server_time,limit:100});
   }
   if(req.query?.view==='contact-numbers') {
    const settings=await sql`SELECT numbers,revision FROM chat_contact_settings WHERE id=true`;
    if(!settings.length)throw new HttpError(503,'Contact information is unavailable.');
    return res.status(200).json({numbers:settings[0].numbers,revision:settings[0].revision,canEdit:isAuthenticatedSuperAdmin(user)});
   }
   const id=req.query?.id;
   if(id!==undefined) {
    if(typeof id!=='string'||!UUID.test(id))throw new HttpError(400,'Invalid request ID.');
    const tickets=await sql`SELECT id,subject,message,status,revision,created_at,updated_at FROM support_requests WHERE id=${id} AND (user_id=${user.id} OR (${staff} AND (NOT ${scoped} OR admin_owns_customer(${user.id}::uuid,user_id))))`;
    if(!tickets.length)throw new HttpError(404,'Conversation not found.');
    const messages=await sql`SELECT id,actor_role,visibility,message,created_at FROM support_messages WHERE request_id=${id} AND (visibility='public' OR ${staff}) ORDER BY created_at DESC,id DESC LIMIT 100`;
    return res.status(200).json({staff,ticket:tickets[0],messages:messages.reverse(),messageLimit:100});
   }
   const tickets=staff
    ? await sql`SELECT r.id,r.subject,r.status,r.revision,r.created_at,r.updated_at,u.email AS customer_email FROM support_requests r JOIN app_users u ON u.id=r.user_id WHERE NOT ${scoped} OR admin_owns_customer(${user.id}::uuid,r.user_id) ORDER BY r.updated_at DESC,r.id DESC LIMIT 50`
    : await sql`SELECT id,subject,status,revision,created_at,updated_at FROM support_requests WHERE user_id=${user.id} ORDER BY updated_at DESC,id DESC LIMIT 50`;
   return res.status(200).json({staff,tickets,limit:50});
  }
  const input=body(req),id=input.id;
  if(input.action==='contact-numbers') {
   if(!isAuthenticatedSuperAdmin(user))throw new HttpError(403,'Super Admin permission required.');
   if(!Number.isInteger(input.revision)||input.revision<1||!Array.isArray(input.numbers)||input.numbers.length>5||typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.length>2000)throw new HttpError(400,'Provide a loaded revision, up to five numbers and a reason of 10–2,000 characters.');
   const numbers=input.numbers.map(item=>{
    if(!item||typeof item.label!=='string'||item.label.trim().length<1||item.label.trim().length>50||typeof item.number!=='string')throw new HttpError(400,'Provide a label and valid phone number for each entry.');
    const number=item.number.trim();
    if(!/^\+?[0-9 ()-]{7,26}$/.test(number)||number.replace(/\D/g,'').length<7||number.replace(/\D/g,'').length>15)throw new HttpError(400,'Phone numbers must contain 7–15 digits and optional spaces, parentheses or hyphens.');
    return {label:item.label.trim(),number};
   });
   const changed=await sql`WITH changed AS (
    UPDATE chat_contact_settings SET numbers=${JSON.stringify(numbers)}::jsonb,revision=revision+1,updated_at=now(),updated_by=${user.id}
    WHERE id=true AND revision=${input.revision} RETURNING numbers,revision
   ), logged AS (
    INSERT INTO chat_contact_events(id,actor_id,revision,numbers,reason) SELECT ${randomUUID()},${user.id},revision,numbers,${input.reason.trim()} FROM changed RETURNING id
   ), security AS (
    INSERT INTO security_events(id,user_id,action) SELECT ${randomUUID()},${user.id},'chat.contacts.updated' FROM changed RETURNING id
   ) SELECT numbers,revision FROM changed`;
   if(!changed.length)throw new HttpError(409,'Contact numbers changed. Reload before saving.');
   return res.status(200).json(changed[0]);
  }
  if(typeof id!=='string'||!UUID.test(id)||!Number.isInteger(input.revision)||input.revision<1)throw new HttpError(400,'Provide a valid request ID and revision.');
  if(!['reply','status'].includes(input.action))throw new HttpError(400,'Unsupported conversation action.');
  if((input.action==='status'||input.visibility==='internal')&&!staff)throw new HttpError(403,'Staff permission required.');
  const rows=await sql`SELECT id,status FROM support_requests WHERE id=${id} AND (user_id=${user.id} OR (${staff} AND (NOT ${scoped} OR admin_owns_customer(${user.id}::uuid,user_id))))`;
  if(!rows.length)throw new HttpError(404,'Conversation not found.');
  // Limited admins must freshly confirm their password for every support write;
  // Super Admin writes require the verified email-code session enforced by isSupportAgent.
  if(staff&&adminRole(user)==='admin'){
   const currentPassword=typeof input.currentPassword==='string'?input.currentPassword:'';
   if(currentPassword.length<8||currentPassword.length>128||!await checkPassword(currentPassword,user.password_hash))throw new HttpError(401,'Current password not recognized.');
  }
  const message=String(input.message||'').trim(),visibility=input.visibility==='internal'?'internal':'public';
  if(input.action==='reply'&&(message.length<1||message.length>4000))throw new HttpError(400,'Use a message of 1–4,000 characters.');
  const next=input.action==='status'?input.status:staff?(visibility==='internal'?rows[0].status:'waiting'):'open';
  if(!['open','in_progress','waiting','resolved','closed'].includes(next))throw new HttpError(400,'Invalid support status.');
  const note=input.action==='reply', noteId=randomUUID(),eventId=randomUUID();
  const changed=await sql`WITH changed AS (
   UPDATE support_requests SET status=${next},revision=revision+1,updated_at=now()
   WHERE id=${id} AND revision=${input.revision} AND (user_id=${user.id} OR (${staff} AND (NOT ${scoped} OR admin_owns_customer(${user.id}::uuid,user_id)))) RETURNING id,user_id,revision,status
  ), posted AS (
   INSERT INTO support_messages(id,request_id,actor_id,actor_role,visibility,message)
   SELECT ${noteId},id,${user.id},${staff?'staff':'customer'},${input.action==='status'?'public':visibility},${input.action==='status'?'Conversation status updated to '+next+'.':message} FROM changed WHERE ${note||staff} RETURNING id
  ), queued AS (
   INSERT INTO email_outbox(id,user_id,event_key,type,payload)
   SELECT ${randomUUID()},changed.user_id,'support-reply:'||posted.id::text,'secure_message',jsonb_build_object('context','support','reference',changed.id::text,'occurredAt',now())
   FROM changed JOIN posted ON true WHERE ${staff&&input.action==='reply'&&visibility==='public'}
   ON CONFLICT(event_key) DO NOTHING RETURNING id
  ), logged AS (
   INSERT INTO security_events(id,user_id,action) SELECT ${eventId},${user.id},${note?'support.reply':'support.status'} FROM changed
  ) SELECT * FROM changed`;
  if(!changed.length)throw new HttpError(409,'This request changed on another device. Reload before replying.');
  if(staff&&input.action==='reply'&&visibility==='public')await attemptUserNotifications(changed[0].user_id);
  const {user_id:ownerId,...ticket}=changed[0];void ownerId;
  return res.status(200).json({ticket});
 }catch(error){return fail(res,error);}
}
