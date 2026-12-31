import {randomBytes,randomUUID} from 'node:crypto';
import {requireCustomerScope} from './admin-customer-management.mjs';
import {requireAdmin,STAFF_PERMISSIONS} from './admin-roles.mjs';
import {checkPassword,hashPassword,HttpError} from './core.mjs';
import {requestAccountLink} from './account-links.mjs';
import {attemptUserNotifications,attemptSignupNotifications,emailConfigured,notificationInsert} from './notifications.mjs';
import {EMAIL_TEMPLATE_TYPES,renderEmail} from './email-templates.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const bootstrap=id=>(process.env.SUPER_ADMIN_IDS||'').split(',').map(x=>x.trim()).includes(id);
export async function staffView(sql,user,search='',usersBefore=null,eventsBefore=null){
 const role=requireAdmin(user,{permission:'customers'});
 if(typeof search!=='string'||search.length>100||(search&&search.length<3))throw new HttpError(400,'Search requires 3–100 characters.');
 if(usersBefore!==null&&!uuid(usersBefore)||eventsBefore!==null&&!uuid(eventsBefore))throw new HttpError(400,'Invalid account or event cursor.');
 if(role!=='super_admin'){
  const users=await sql`SELECT u.id,u.email,u.profile->>'name' AS name,u.created_at,u.email_verified_at,(u.mfa_secret IS NOT NULL) AS mfa_enabled FROM app_users u WHERE admin_owns_customer(${user.id}::uuid,u.id) AND (${search}='' OR strpos(lower(u.email),lower(${search}))>0 OR u.id::text=${search}) AND (${usersBefore}::uuid IS NULL OR (u.created_at,u.id)<(SELECT c.created_at,c.id FROM app_users c WHERE c.id=${usersBefore}::uuid AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,c.id)) AND (${search}='' OR strpos(lower(c.email),lower(${search}))>0 OR c.id::text=${search}))) ORDER BY u.created_at DESC,u.id DESC LIMIT 101`;
  const events=await sql`SELECT id,actor_id,user_id,action,payload,created_at FROM staff_management_events WHERE actor_id=${user.id} AND action='user.create' AND (${eventsBefore}::uuid IS NULL OR (created_at,id)<(SELECT c.created_at,c.id FROM staff_management_events c WHERE c.id=${eventsBefore}::uuid AND c.actor_id=${user.id} AND c.action='user.create')) ORDER BY created_at DESC,id DESC LIMIT 101`;
  return {users:users.slice(0,100).map(u=>({...u,active:null,permissions:null,revision:0,bootstrap:false,legacyAdmin:false})),events:events.slice(0,100),usersNextCursor:users.length>100?users[99].id:null,eventsNextCursor:events.length>100?events[99].id:null,permissions:[],emailConfigured:emailConfigured(),limit:100,customerInvitesOnly:true};
 }
 const users=await sql`SELECT u.id,u.email,u.profile->>'name' AS name,u.created_at,u.email_verified_at,(u.mfa_secret IS NOT NULL) AS mfa_enabled,s.active,s.permissions,coalesce(s.revision,0) AS revision FROM app_users u LEFT JOIN staff_access s ON s.user_id=u.id WHERE (${search}='' OR strpos(lower(u.email),lower(${search}))>0 OR u.id::text=${search}) AND (${usersBefore}::uuid IS NULL OR (u.created_at,u.id)<(SELECT c.created_at,c.id FROM app_users c WHERE c.id=${usersBefore}::uuid AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,c.id)) AND (${search}='' OR strpos(lower(c.email),lower(${search}))>0 OR c.id::text=${search}))) ORDER BY u.created_at DESC,u.id DESC LIMIT 101`;
 const events=await sql`SELECT id,actor_id,user_id,action,payload,created_at FROM staff_management_events WHERE (${eventsBefore}::uuid IS NULL OR (created_at,id)<(SELECT c.created_at,c.id FROM staff_management_events c WHERE c.id=${eventsBefore}::uuid)) ORDER BY created_at DESC,id DESC LIMIT 101`;
 return {users:users.slice(0,100).map(u=>({...u,bootstrap:bootstrap(u.id),legacyAdmin:!u.permissions&&(process.env.FUNDING_ADMIN_IDS||'').split(',').map(s=>s.trim()).includes(u.id)})),events:events.slice(0,100),usersNextCursor:users.length>100?users[99].id:null,eventsNextCursor:events.length>100?events[99].id:null,permissions:STAFF_PERMISSIONS,emailConfigured:emailConfigured(),limit:100};
}
export async function manageStaff(sql,user,input,req){
 const role=requireAdmin(user,{permission:'customers'});
 if(role!=='super_admin'&&input.operation!=='setup.send'&&(input.operation!=='user.create'||input.role!=='customer'||!Array.isArray(input.permissions)||input.permissions.length!==0||input.revision!==0))throw new HttpError(403,'Limited Admin may only create customer accounts without staff permissions. Staff changes require Super Admin.');
 if(!uuid(input.requestId)||!['user.create','staff.set','setup.send'].includes(input.operation)||typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.length>2000)throw new HttpError(400,'Provide a request ID, supported operation and reason of 10–2,000 characters.');
 const id=input.operation==='user.create'?input.requestId:input.userId;
 if(!uuid(id))throw new HttpError(400,'Select a valid account.');
 if(role!=='super_admin'&&input.operation==='setup.send'){await requireCustomerScope(sql,user,id);const target=(await sql`SELECT id FROM app_users WHERE id=${id} AND NOT EXISTS(SELECT 1 FROM staff_access WHERE user_id=${id} AND active)`)[0];if(!target||bootstrap(id)||(process.env.FUNDING_ADMIN_IDS||'').split(',').map(v=>v.trim()).includes(id))throw new HttpError(403,'Setup links are limited to customer accounts.');}
 if(role!=='super_admin'&&(await sql`SELECT id FROM staff_management_events WHERE id=${input.requestId}::uuid AND actor_id=${user.id} AND action='user.create' AND NOT admin_owns_customer(${user.id}::uuid,user_id)`).length)throw new HttpError(404,'This customer is no longer assigned to you.');
 if(input.operation==='staff.set'&&(id===user.id||bootstrap(id)))throw new HttpError(403,'Self-access and bootstrap Super Admin changes are not allowed here.');
 let data={reason:input.reason.trim()};let hash='';
 if(input.operation!=='setup.send'){
  if(!['customer','admin'].includes(input.role)||!Array.isArray(input.permissions)||input.permissions.some(p=>!STAFF_PERMISSIONS.includes(p))||new Set(input.permissions).size!==input.permissions.length||!Number.isInteger(input.revision)||input.revision<0||typeof input.active!=='boolean'||(input.active&&input.permissions.length===0&&input.role==='admin'))throw new HttpError(400,'Select a role, explicit permissions, active state and current revision.');
  data={...data,role:input.role,active:input.role==='admin'&&input.active,permissions:input.role==='admin'?[...input.permissions].sort():[],revision:input.revision};
 }
 if(input.operation==='user.create'){
  const email=String(input.email||'').trim().toLowerCase(),name=String(input.name||'').trim();
  if(!/^\S+@\S+\.\S+$/.test(email)||email.length>254||name.length<2||name.length>100||input.revision!==0)throw new HttpError(400,'Enter a valid email and a name of 2–100 characters.');
  if(input.sendEmail===true&&!emailConfigured())throw new HttpError(503,'Configure email delivery before requesting account emails.');
  if(input.sendEmail!==undefined&&typeof input.sendEmail!=='boolean')throw new HttpError(400,'Choose whether to send account emails.');
  const sendEmail=input.sendEmail===true,provided=typeof input.initialPassword==='string'&&input.initialPassword.length>0;
  if(!sendEmail&&!provided)throw new HttpError(400,'Set an initial account password, or explicitly choose to email setup links.');
  data={...data,email,name,sendEmail,passwordProvided:provided};
  hash=await hashPassword(provided?input.initialPassword:randomBytes(48).toString('base64url'));
  const prior=await sql`SELECT u.password_hash FROM staff_management_events e JOIN app_users u ON u.id=e.user_id WHERE e.id=${input.requestId}::uuid AND e.actor_id=${user.id} AND e.action='user.create'`;
  if(prior.length&&provided&&!await checkPassword(input.initialPassword,prior[0].password_hash))throw new HttpError(409,'The initial password differs or has since changed. Reconcile the saved account before retrying.');
 }
 if(input.operation==='setup.send'){
  const emailType=input.emailType??'both';if(!['both','verify','reset'].includes(emailType))throw new HttpError(400,'Choose a supported account setup email.');
  data={...data,emailType};
  if(!emailConfigured())throw new HttpError(503,'Account email delivery is not configured.');
 }
 try{await sql`SELECT admin_manage_staff(${input.requestId}::uuid,${user.id}::uuid,${id}::uuid,${input.operation},${JSON.stringify(data)}::jsonb,${hash})`;}
 catch(error){if(error.code==='23505')throw new HttpError(409,'An account with this email already exists. Search for it instead.');if(error.code==='40001')throw new HttpError(409,'Access or retry details changed. Reload before submitting another change.');if(error.code==='P0002')throw new HttpError(404,'Account not found.');throw error;}
 if(input.operation==='user.create')await attemptSignupNotifications();
 let emailStatus='not_requested';
 if(input.operation==='user.create'&&input.sendEmail===true||input.operation==='setup.send'){
  const rows=await sql`SELECT id,email,email_verified_at FROM app_users WHERE id=${id}`;
  const emailType=input.operation==='user.create'?'both':data.emailType||'both';
  try{
   const results=[];
   if(emailType==='both'||emailType==='reset')results.push(input.operation==='user.create'&&data.passwordProvided?{accepted:true}:await requestAccountLink(req,'reset',rows[0].email,undefined,{invitation:input.operation==='user.create'}));
   if(emailType==='both'||emailType==='verify')results.push(rows[0].email_verified_at?{accepted:true}:await requestAccountLink(req,'verify',rows[0].email,rows[0]));
   emailStatus=emailType==='verify'&&rows[0].email_verified_at?'not_applicable':results.every(result=>result?.accepted)?'requested':'retry_required';
  }catch{emailStatus='retry_required';}
 }
 if(input.operation!=='user.create'||input.sendEmail===true)await attemptUserNotifications(id);
 return {id,saved:true,emailStatus,sessionsRevoked:input.operation==='staff.set',customerFundsChanged:false};
}

/** Render a safe admin-only email template preview; never queues or sends mail. */
export function previewAdminEmail(user,input){
 requireAdmin(user,{permission:'customers'});
 const type=String(input.type||''),name=String(input.name||'').trim(),email=String(input.email||'').trim().toLowerCase();
 if(!EMAIL_TEMPLATE_TYPES.includes(type))throw new HttpError(400,'Choose a supported email template.');
 if(name.length<2||name.length>100||/[\u0000-\u001f\u007f]/.test(name)||!/^\S+@\S+\.\S+$/.test(email)||email.length>254)throw new HttpError(400,'Enter a valid recipient name and email for the preview.');
 let origin;
 try{origin=new URL(process.env.APP_ORIGIN).origin;}catch{throw new HttpError(503,'Application origin is unavailable for email preview.');}
 const rendered=renderEmail(type,{name,reference:'PREVIEW-ONLY',occurredAt:'2026-01-01T12:00:00.000Z',asset:'USD',units:'0',decimals:2,amount:'$0.00',amountCents:'100',rewardKind:'signup',status:'PREVIEW ONLY',destinationMasked:'Preview only',destinationKind:'ach',method:'ach',details:[['Preview','Sample content only; no email is sent.']]},origin);
 return {type,name,email,subject:rendered.subject,html:rendered.html,text:rendered.text,previewOnly:true,sendingAllowed:type==='invite_setup'};
}

/** Admin may resend selected account lifecycle messages to a stored customer email. */
export async function sendCustomerEmail(sql,user,input,req){
 const role=requireAdmin(user,{permission:'customers'});
 const userId=String(input.userId||''),emailType=String(input.emailType||''),reason=String(input.reason||'').trim(),requestId=String(input.requestId||'');
 if(!uuid(userId)||!uuid(requestId)||reason.length<10||reason.length>2000||!['welcome','verify','reset'].includes(emailType))throw new HttpError(400,'Choose a supported customer email, account and request reference, and provide a reason of 10–2,000 characters.');
 if(emailType!=='welcome')return manageStaff(sql,user,{operation:'setup.send',userId,emailType,requestId,reason,revision:0,role:'customer',active:false,permissions:[]},req);
 if(!emailConfigured())throw new HttpError(503,'Account email delivery is not configured.');
 if(role!=='super_admin')await requireCustomerScope(sql,user,userId);
 const rows=await sql`SELECT id,email,profile->>'name' AS name FROM app_users WHERE id=${userId} AND NOT EXISTS(SELECT 1 FROM staff_access s WHERE s.user_id=app_users.id)`,target=rows[0];
 const configuredAdmin=(process.env.FUNDING_ADMIN_IDS||'').split(',').map(value=>value.trim()).includes(userId);
 if(!target||bootstrap(userId)||configuredAdmin)throw new HttpError(404,'Customer account not found.');
 const eventKey=`admin-manual-email:welcome:${requestId}`;
 const existing=await sql`SELECT user_id,type,status FROM email_outbox WHERE event_key=${eventKey}`;
 if(existing[0]&&(existing[0].user_id!==userId||existing[0].type!=='welcome'))throw new HttpError(409,'Request reference is already tied to a different email operation.');
 if(!existing[0])await sql.transaction([
  notificationInsert(sql,userId,'welcome',{name:target.name||'Investor',reference:requestId},eventKey),
  sql`INSERT INTO security_events(id,user_id,action) VALUES(${randomUUID()},${user.id},'admin.email.welcome.requested')`
 ]);
 await attemptUserNotifications(userId);
 const status=await sql`SELECT status FROM email_outbox WHERE event_key=${eventKey} AND user_id=${userId} AND type='welcome'`;
 if(!status.length)throw new HttpError(503,'Welcome email could not be queued.');
 return {id:userId,emailType,emailStatus:status[0].status==='accepted'?'provider_accepted':status[0].status==='failed'?'retry_required':status[0].status==='skipped'?'skipped':'queued',providerDeliveryConfirmed:false,customerFundsChanged:false};
}
