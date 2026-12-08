import {HttpError} from './core.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const keyPattern=/^(hold:[12]|review:[0-9]{10}|payout:(prepared|sent|completed|failed|returned))$/;
function parseCursor(value,id){
 if(value===null)return null;
 try{
  if(typeof value!=='string'||value.length>512||!/^[A-Za-z0-9_-]+$/.test(value))throw new Error();
  const c=JSON.parse(Buffer.from(value,'base64url').toString('utf8'));
  if(!c||c.id!==id||typeof c.key!=='string'||!keyPattern.test(c.key)||typeof c.time!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(c.time)||c.time.startsWith('0000')||!Number.isFinite(Date.parse(c.time))||new Date(c.time).toISOString().slice(0,19)!==c.time.slice(0,19))throw new Error();
  return c;
 }catch{throw new HttpError(400,'Invalid withdrawal timeline cursor.');}
}
export async function withdrawalTimeline(sql,user,id,before){
 if(typeof id!=='string'||!uuid.test(id))throw new HttpError(400,'Invalid withdrawal ID.');
 const cursor=parseCursor(before,id);
 const owner=await sql`SELECT id FROM withdrawal_requests WHERE id=${id}::uuid AND user_id=${user.id}::uuid`;
 if(!owner.length)throw new HttpError(404,'Withdrawal not found.');
 // Metadata only: no staff notes, actor details, destination, provider or
 // evidence references. Ordering uses full PostgreSQL microsecond timestamps.
 const rows=await sql`WITH events AS (
  SELECT e.created_at AS occurred_at,'hold:'||e.sequence::text AS event_key,
   CASE e.state WHEN 'held' THEN 'funds_held' WHEN 'released' THEN 'funds_released' ELSE 'debit_recorded' END AS kind
   FROM fund_reservation_events e WHERE e.reservation_id=${id}::uuid
  UNION ALL SELECT e.created_at,'review:'||lpad(e.revision::text,10,'0'),'review_'||e.decision FROM admin_review_events e WHERE e.reservation_id=${id}::uuid
  UNION ALL SELECT p.created_at,'payout:prepared','payout_prepared' FROM withdrawal_payout_preparations p WHERE p.withdrawal_id=${id}::uuid
  UNION ALL SELECT p.created_at,'payout:sent','payout_sent' FROM withdrawal_payout_records p WHERE p.withdrawal_id=${id}::uuid
  UNION ALL SELECT p.created_at,'payout:completed','payout_completed' FROM withdrawal_payout_completions p WHERE p.withdrawal_id=${id}::uuid
  UNION ALL SELECT p.created_at,'payout:failed','payout_failed' FROM withdrawal_payout_failures p WHERE p.withdrawal_id=${id}::uuid
  UNION ALL SELECT p.created_at,'payout:returned','payout_returned' FROM withdrawal_payout_refunds p WHERE p.withdrawal_id=${id}::uuid
 ) SELECT kind,event_key,to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at FROM events
 WHERE (${cursor===null} OR (occurred_at,event_key)<(${cursor?.time||null}::timestamptz,${cursor?.key||null}::text))
 ORDER BY occurred_at DESC,event_key DESC LIMIT 51`;
 const page=rows.slice(0,50),last=page.at(-1);
 const nextCursor=rows.length>50?Buffer.from(JSON.stringify({id,time:last.occurred_at,key:last.event_key})).toString('base64url'):null;
 return {events:page.map(({kind,occurred_at})=>({kind,occurred_at})),nextCursor,limit:50};
}
