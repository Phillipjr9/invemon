import {db,headers,guard,session,body,rateLimit,HttpError,fail} from '../core.mjs';
const eventId=/^(journal|withdrawal|review|cancelled|admin|management|communication|payout-sent|payout-completed|payout-failed|payout-refund|support):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','POST']);const user=await session(req),sql=db();await rateLimit(req,`activity-${user.id}`,req.method==='GET'?120:40);
  if(req.method==='POST'){
   const input=body(req);
   if(input.action==='read'){
    if(typeof input.id!=='string'||!eventId.test(input.id))throw new HttpError(400,'Invalid notification ID.');
    const found=await sql`SELECT id FROM customer_activity_events WHERE id=${input.id} AND user_id=${user.id}`;
    if(!found.length)throw new HttpError(404,'Notification not found.');
    await sql`INSERT INTO account_notification_reads(user_id,event_id) SELECT ${user.id},id FROM customer_activity_events WHERE user_id=${user.id} AND id=${input.id} ON CONFLICT DO NOTHING`;
   }else if(input.action==='read-all'){
    // Mark only events present in this statement's snapshot, not future events.
    await sql`INSERT INTO account_notification_reads(user_id,event_id) SELECT ${user.id},id FROM customer_activity_events WHERE user_id=${user.id} ON CONFLICT DO NOTHING`;
   }else throw new HttpError(400,'Unsupported notification action.');
   return res.status(200).json({ok:true});
  }
  const params=new URL(req.url||'/api/activity','https://internal.invalid').searchParams;
  const view=params.get('view')||'feed';if(!['feed','inbox'].includes(view))throw new HttpError(400,'Unsupported activity view.');
  const before=params.get('before');if(before!==null&&!eventId.test(before))throw new HttpError(400,'Invalid activity cursor.');
  const category=params.get('category')||'all',from=params.get('from')||null,to=params.get('to')||null;
  const validDate=value=>value===null||(value.slice(0,4)!=='0000'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value);
  if(!['all','events','transactions','accounting','withdrawals','account','communications'].includes(category)||!validDate(from)||!validDate(to)||(from&&to&&from>to))throw new HttpError(400,'Invalid activity filters.');
  if(view==='inbox'&&(category!=='all'||from||to))throw new HttpError(400,'Inbox filters are not supported.');
  const rows=await sql`SELECT e.id,e.created_at,e.kind,e.title,e.description,e.reference,e.destination,e.amounts,(r.event_id IS NOT NULL) AS read
   FROM customer_activity_events e LEFT JOIN account_notification_reads r ON r.user_id=e.user_id AND r.event_id=e.id
   WHERE e.user_id=${user.id}
   AND (${category}='all' OR (${category}='events' AND e.kind<>'accounting') OR (${category}='transactions' AND (e.kind='accounting' OR left(e.kind,11)='withdrawal_')) OR (${category}='accounting' AND e.kind='accounting') OR (${category}='withdrawals' AND left(e.kind,11)='withdrawal_') OR (${category}='communications' AND e.kind IN ('communication','support_update')) OR (${category}='account' AND (left(e.kind,6)='admin_' OR e.kind='account_update')))
   AND (${from}::date IS NULL OR e.created_at>=(${from}::date::timestamp AT TIME ZONE 'UTC'))
   AND (${to}::date IS NULL OR e.created_at<((${to}::date+1)::timestamp AT TIME ZONE 'UTC'))
   AND (${before}::text IS NULL OR (e.created_at,e.id)<(SELECT c.created_at,c.id FROM customer_activity_events c WHERE c.id=${before} AND c.user_id=${user.id}))
   ORDER BY e.created_at DESC,e.id DESC LIMIT 31`;
  const entries=rows.slice(0,30).map(entry=>entry.kind==='communication'?{...entry,description:'Open Messages to review this update. Message content is not included in email.'}:entry.description==='A promotional bonus was credited to your USD balance. Signup bonuses remain locked until administrator approval; referral bonuses are withdrawable on credit.'?{...entry,description:'A promotional bonus was credited to your USD balance. Sign-up bonuses remain locked until review is complete; referral bonuses are withdrawable once credited.'}:entry);
  const counts=view==='inbox'?await sql`SELECT count(*)::text AS count FROM customer_activity_events e WHERE e.user_id=${user.id} AND NOT EXISTS(SELECT 1 FROM account_notification_reads r WHERE r.user_id=e.user_id AND r.event_id=e.id)`:null;
  return res.status(200).json({entries,nextCursor:rows.length>30?entries.at(-1).id:null,...(counts?{unreadCount:counts[0].count}:{}),notice:'Requests and reviews are not posted payments. Accounting changes are not independent proof of settlement.'});
 }catch(error){return fail(res,error);}
}
