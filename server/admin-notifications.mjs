import { HttpError } from './core.mjs';
import { requireAdmin } from './admin-roles.mjs';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 20;

// The scope mirrors the rest of the Admin console: Super Admin sees every
// sign-up; a limited Administrator sees sign-ups for customers assigned to them.
async function unreadCount(sql, user, superAdmin) {
  const rows = await sql`SELECT count(*)::int AS count FROM admin_notifications n
   WHERE n.kind='signup' AND (${superAdmin} OR admin_owns_customer(${user.id}::uuid,n.user_id))
   AND NOT EXISTS(SELECT 1 FROM admin_notification_reads r WHERE r.admin_id=${user.id} AND r.notification_id=n.id)`;
  return rows[0]?.count || 0;
}

export async function adminSignupNotificationsView(sql, user, query = {}) {
  const role = requireAdmin(user, { permission: 'customers' });
  const superAdmin = role === 'super_admin';
  const before = query.before ?? null;
  if (before !== null && (typeof before !== 'string' || !uuid.test(before))) throw new HttpError(400, 'Invalid notification cursor.');
  const rows = await sql`SELECT n.id,n.created_at,n.user_id,u.email,u.created_at AS registered_at,
    (u.email_verified_at IS NOT NULL) AS email_verified,u.email_verified_at,
    (u.mfa_secret IS NOT NULL) AS mfa_enabled,u.access_status,
    coalesce(n.payload->'profile',u.profile,'{}'::jsonb) AS profile,
    coalesce((n.payload->>'emailVerified')::boolean,u.email_verified_at IS NOT NULL) AS signup_email_verified,
    EXISTS(SELECT 1 FROM google_identities g WHERE g.user_id=n.user_id) AS google_linked,
   EXISTS(SELECT 1 FROM account_legal_acceptances a WHERE a.user_id=n.user_id AND a.source='signup') AS self_signup,
    EXISTS(SELECT 1 FROM staff_management_events e WHERE e.user_id=n.user_id AND e.action='user.create') AS created_by_staff,
    la.policy_version,la.accepted_at AS policy_accepted_at,la.source AS policy_source,
    owner.email AS assigned_admin_email,
    (ar.notification_id IS NOT NULL) AS read
   FROM admin_notifications n
   JOIN app_users u ON u.id=n.user_id
   LEFT JOIN LATERAL(SELECT policy_version,accepted_at,source FROM account_legal_acceptances WHERE user_id=n.user_id ORDER BY accepted_at DESC LIMIT 1)la ON true
   LEFT JOIN LATERAL(SELECT a.email FROM customer_admin_assignments c JOIN app_users a ON a.id=c.owner_id WHERE c.user_id=n.user_id)owner ON true
   LEFT JOIN admin_notification_reads ar ON ar.admin_id=${user.id} AND ar.notification_id=n.id
   WHERE n.kind='signup' AND (${superAdmin} OR admin_owns_customer(${user.id}::uuid,n.user_id))
    AND (${before}::uuid IS NULL OR (n.created_at,n.id)<(SELECT c.created_at,c.id FROM admin_notifications c WHERE c.id=${before}::uuid))
   ORDER BY n.created_at DESC,n.id DESC LIMIT ${PAGE_SIZE + 1}`;
  const notifications = rows.slice(0, PAGE_SIZE).map(row => ({
    id: row.id, user_id: row.user_id, email: row.email,
    created_at: row.created_at, registered_at: row.registered_at,
    email_verified: row.email_verified, signup_email_verified: row.signup_email_verified,
    mfa_enabled: row.mfa_enabled, access_status: row.access_status,
    profile: row.profile || {}, google_linked: row.google_linked, created_by_staff: row.created_by_staff,
    policy_version: row.policy_version, policy_accepted_at: row.policy_accepted_at, policy_source: row.policy_source,
    assigned_admin_email: row.assigned_admin_email, read: row.read,
  }));
  return {
    notifications,
    nextCursor: rows.length > PAGE_SIZE ? notifications.at(-1)?.id ?? null : null,
    limit: PAGE_SIZE,
    unreadCount: await unreadCount(sql, user, superAdmin),
    notice: 'Sign-up details are a record of what the account holder submitted, not proof of identity, funding or eligibility. Password hashes, MFA secrets and session tokens are never shown.',
  };
}

export async function manageAdminSignupNotifications(sql, user, input) {
  const role = requireAdmin(user, { permission: 'customers' });
  const superAdmin = role === 'super_admin';
  if (input.operation === 'read') {
    if (typeof input.id !== 'string' || !uuid.test(input.id)) throw new HttpError(400, 'Invalid notification ID.');
    const found = await sql`SELECT n.id FROM admin_notifications n
     WHERE n.id=${input.id} AND n.kind='signup' AND (${superAdmin} OR admin_owns_customer(${user.id}::uuid,n.user_id))`;
    if (!found.length) throw new HttpError(404, 'Sign-up notification not found.');
    await sql`INSERT INTO admin_notification_reads(admin_id,notification_id) VALUES(${user.id},${input.id}) ON CONFLICT DO NOTHING`;
  } else if (input.operation === 'read-all') {
    await sql`INSERT INTO admin_notification_reads(admin_id,notification_id)
     SELECT ${user.id},n.id FROM admin_notifications n
     WHERE n.kind='signup' AND (${superAdmin} OR admin_owns_customer(${user.id}::uuid,n.user_id))
     ON CONFLICT DO NOTHING`;
  } else {
    throw new HttpError(400, 'Unsupported notification operation.');
  }
  return { ok: true, unreadCount: await unreadCount(sql, user, superAdmin) };
}

// Default to configured Super Admins. An explicit non-empty allowlist narrows
// recipients; disabling alerts leaves durable jobs pending for later recovery.
export function adminSignupAlertRecipientIds() {
  if(process.env.ADMIN_SIGNUP_ALERTS_ENABLED==='false')return [];
  const parse=name=>String(process.env[name]||'').split(',').map(value=>value.trim()).filter(value=>uuid.test(value));
  const superAdmins=parse('SUPER_ADMIN_IDS').filter(id=>id===id.toLowerCase());
  const restricted=String(process.env.ADMIN_SIGNUP_ALERT_IDS||'').trim();
  const selected=restricted?parse('ADMIN_SIGNUP_ALERT_IDS').map(id=>id.toLowerCase()):superAdmins;
  return [...new Set(selected.filter(id=>superAdmins.includes(id)))];
}

// Alert emails deliberately omit profile and contact details. Staff can open
// the authorized console to view the captured signup record.
export function adminSignupAlertPayload({userId,emailVerified=false,method='Account creation',occurredAt}) {
  return {name:'New account',occurredAt:occurredAt?new Date(occurredAt).toISOString():new Date().toISOString(),
    reference:String(userId),details:[['Account ID',String(userId)],['Sign-up method',method],['Email verified at sign-up',emailVerified?'Yes':'No']]};
}
async function eligibleRecipients(sql){
  const ids=adminSignupAlertRecipientIds();if(!ids.length)return [];
  return sql`SELECT id FROM app_users WHERE id=ANY(${ids}::uuid[]) AND email_verified_at IS NOT NULL AND mfa_secret IS NOT NULL AND access_status='active' ORDER BY created_at,id`;
}
async function enqueue(sql,signup,recipients){
  if(!recipients.length)return 0;
  const payload=adminSignupAlertPayload(signup),ids=recipients.map(recipient=>recipient.id);
  const inserted=await sql`INSERT INTO email_outbox(id,user_id,event_key,type,payload)
   SELECT gen_random_uuid(),recipient.id,'admin-signup:'||${signup.userId}::text||':'||recipient.id::text,'admin_signup_alert',${JSON.stringify(payload)}::jsonb
   FROM unnest(${ids}::uuid[]) AS recipient(id) WHERE recipient.id<>${signup.userId}::uuid
   ON CONFLICT(event_key) DO NOTHING RETURNING id`;
  return inserted.length;
}
// Kept for operational callers; stable event keys make retries safe.
export async function queueAdminSignupAlerts(sql,signup){return enqueue(sql,signup,await eligibleRecipients(sql));}

// Jobs were inserted in the signup transaction. Partial failures are safe to
// retry because every recipient has a deterministic outbox event key.
export async function reconcileAdminSignupAlerts(sql){
  const recipients=await eligibleRecipients(sql);if(!recipients.length)return {processed:0,queued:0};
  const jobs=await sql`SELECT j.notification_id,n.user_id,n.created_at,n.payload,
   EXISTS(SELECT 1 FROM google_identities g WHERE g.user_id=n.user_id) AS google_linked,
   EXISTS(SELECT 1 FROM account_legal_acceptances a WHERE a.user_id=n.user_id AND a.source='signup') AS self_signup,
   EXISTS(SELECT 1 FROM staff_management_events e WHERE e.user_id=n.user_id AND e.action='user.create') AS created_by_staff
   FROM signup_alert_jobs j JOIN admin_notifications n ON n.id=j.notification_id
   WHERE j.processed_at IS NULL ORDER BY j.created_at,j.notification_id LIMIT 10`;
  let processed=0,queued=0;
  for(const job of jobs){
    try{
      queued+=await enqueue(sql,{userId:job.user_id,emailVerified:job.payload?.emailVerified===true,occurredAt:job.created_at,method:job.created_by_staff?'Created by staff':job.google_linked?'Google sign-up':job.self_signup?'Email and password':'Account creation'},recipients);
      await sql`UPDATE signup_alert_jobs SET processed_at=now() WHERE notification_id=${job.notification_id} AND processed_at IS NULL`;
      processed++;
    }catch(error){console.error('Admin sign-up alert deferred',{code:error.code});}
  }
  return {processed,queued};
}
