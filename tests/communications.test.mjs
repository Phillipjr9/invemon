import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL('../db/'+file,import.meta.url),'utf8'));
const sql=(parts,...values)=>pg.query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values).then(r=>r.rows);
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';
const {hashPassword}=await import('../server/core.mjs');
const {default:adminHandler}=await import('../server/routes/admin.mjs');
const {default:handler}=await import('../server/routes/communications.mjs');
const {default:accountHandler}=await import('../server/routes/account.mjs');
const superAdmin=randomUUID(),manager=randomUUID(),otherManager=randomUUID(),customer=randomUUID(),other=randomUUID(),password='Test communications password!';
const tokens=new Map();
for(const [index,id]of [superAdmin,manager,otherManager,customer,other].entries()){
 const token=String(index+1).repeat(64);tokens.set(id,token);
 await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-secret')",[id,`communication-${index}@example.invalid`,await hashPassword(password)]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(token).digest('hex'),id]);
}
for(const id of [manager,otherManager])await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\"]',1,$2)",[id,superAdmin]);
await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[customer,manager]);process.env.SUPER_ADMIN_IDS=superAdmin;
let calls=0;
async function call(route,{user=customer,method='GET',data,query={},origin='https://invemon.example'}={}){let status=200,body;await route({method,query,body:data,url:'/api/communications',headers:{origin,'content-type':'application/json','x-forwarded-for':`192.0.2.${++calls}`,cookie:user?`__Host-invemon-session=${tokens.get(user)}`:''}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return {status,body};}
const staffRead=(query={},user=manager)=>call(adminHandler,{user,query:{view:'communications',customerId:customer,...query}});
const staffWrite=(operation,extra={},user=manager)=>call(adminHandler,{user,method:'POST',data:{action:'communication',operation,customerId:customer,requestId:randomUUID(),reason:'Approved private customer communication',currentPassword:password,...extra}});
const customerWrite=(operation,extra={},user=customer)=>call(handler,{user,method:'POST',data:{operation,requestId:randomUUID(),...extra}});
let threadId,noticeId;
test('secure communications require sessions, same origin and scoped staff access',async()=>{
 assert.equal((await call(handler,{user:null})).status,401);assert.equal((await call(handler,{method:'DELETE'})).status,405);
 assert.equal((await call(handler,{method:'POST',origin:'https://evil.invalid',data:{operation:'notice.dismiss'}})).status,403);
 assert.equal((await staffRead({},otherManager)).status,404);
 assert.equal((await staffWrite('thread.create',{subject:'Portfolio review',message:'Private portfolio discussion',currentPassword:'wrong'})).status,401);
 assert.equal((await customerWrite('notice.publish',{title:'forged',body:'not allowed',staff:true})).status,403);
});
test('staff can open an idempotent secure thread with a safe atomic email, not message content',async()=>{
 threadId=randomUUID();const input={requestId:threadId,subject:'Portfolio review',message:'Private portfolio discussion'};
 assert.equal((await staffWrite('thread.create',input)).status,200);assert.equal((await staffWrite('thread.create',input)).status,200);
 assert.equal((await staffWrite('thread.create',{...input,message:'Changed retry'})).status,409);
 assert.equal((await pg.query('SELECT count(*) FROM communication_messages WHERE thread_id=$1',[threadId])).rows[0].count,1);
 const email=(await pg.query('SELECT type,payload FROM email_outbox WHERE event_key=$1',['communication:'+threadId])).rows;assert.equal(email.length,1);assert.equal(email[0].type,'secure_message');assert.deepEqual(Object.keys(email[0].payload).sort(),['occurredAt','reference']);assert.equal(JSON.stringify(email).includes('Private portfolio'),false);
 const timeline=(await pg.query('SELECT title,description FROM customer_activity_events WHERE id=$1',['communication:'+threadId])).rows[0];assert.equal(timeline.title,'New secure message');assert.equal(JSON.stringify(timeline).includes('Approved private'),false);
});
test('internal notes never enter customer responses, activity, exports or notification payloads',async()=>{
 const noteId=randomUUID();assert.equal((await staffWrite('message.send',{requestId:noteId,threadId,revision:1,visibility:'internal',message:'INTERNAL-ONLY diagnostic note'})).status,200);
 assert.equal((await pg.query('SELECT count(*) FROM email_outbox WHERE event_key=$1',['communication:'+noteId])).rows[0].count,0);
 assert.equal((await pg.query('SELECT count(*) FROM customer_activity_events WHERE id=$1',['communication:'+noteId])).rows[0].count,0);
 let mine=await call(handler,{query:{threadId}});assert.equal(mine.status,200);assert.equal(mine.body.messages.length,1);assert.equal(JSON.stringify(mine.body).includes('INTERNAL-ONLY'),false);
 assert.equal((await staffRead({threadId})).body.messages.length,2);
 assert.equal((await staffWrite('message.send',{threadId,revision:1,visibility:'public',message:'Stale reply'})).status,409);
 assert.equal((await staffWrite('message.send',{threadId,revision:2,visibility:'public',message:'Please review your plan.'})).status,200);
 assert.equal((await customerWrite('message.send',{threadId,revision:3,message:'Attempted secret note',visibility:'internal',staff:true})).status,403);
 assert.equal((await customerWrite('message.send',{threadId,revision:3,message:'Customer reply',visibility:'public',actor_role:'staff',customerId:other})).status,200);
 mine=await call(handler,{query:{threadId}});assert.equal(mine.body.messages.length,3);assert.equal(mine.body.messages.at(-1).actor_role,'customer');
 assert.equal((await call(handler,{user:other,query:{threadId}})).status,404);
 assert.equal((await customerWrite('message.send',{threadId,revision:4,message:'Other customer reply'},other)).status,404);
 const exported=await call(accountHandler,{method:'POST',data:{action:'export'}});assert.equal(exported.status,200);assert.equal(exported.body.secureMessages.length,3);assert.equal(JSON.stringify(exported.body).includes('INTERNAL-ONLY'),false);
});
test('conversation close/reopen is revision checked and customers cannot change status',async()=>{
 assert.equal((await customerWrite('thread.status',{threadId,revision:4,status:'closed'})).status,403);
 assert.equal((await staffWrite('thread.status',{threadId,revision:4,status:'closed'})).status,200);
 assert.equal((await customerWrite('message.send',{threadId,revision:5,message:'Closed reply'})).status,409);
 assert.equal((await staffWrite('thread.status',{threadId,revision:5,status:'open'})).status,200);
});
test('targeted notices support own-account dismissal and audited withdrawal without deletion',async()=>{
 noticeId=randomUUID();const input={requestId:noticeId,title:'Portfolio documentation',body:'Please review <script>literal text only</script>.'};
 assert.equal((await staffWrite('notice.publish',input)).status,200);assert.equal((await staffWrite('notice.publish',input)).status,200);
 assert.equal((await call(handler,{query:{view:'notices'}})).body.notices.length,1);assert.equal((await call(handler,{user:other,query:{view:'notices'}})).body.notices.length,0);
 assert.equal((await customerWrite('notice.dismiss',{noticeId},other)).status,404);
 const dismissId=randomUUID();assert.equal((await customerWrite('notice.dismiss',{noticeId,requestId:dismissId})).status,200);assert.equal((await customerWrite('notice.dismiss',{noticeId,requestId:dismissId})).status,200);
 assert.equal((await call(handler,{query:{view:'notices'}})).body.notices.length,0);assert.equal((await staffRead()).body.notices[0].active,true);
 assert.equal((await staffWrite('notice.withdraw',{noticeId,revision:1})).status,200);assert.equal((await staffWrite('notice.withdraw',{noticeId,revision:1})).status,409);
 assert.equal((await pg.query('SELECT active FROM customer_notices WHERE id=$1',[noticeId])).rows[0].active,false);
});
test('older-message pagination remains scoped and internal-note cursor cannot reveal notes',async()=>{
 for(let n=0;n<105;n++)await pg.query("INSERT INTO communication_messages(id,thread_id,actor_id,actor_role,visibility,message,created_at) VALUES($1,$2,$3,'staff','public',$4,now()+($5*interval '1 minute'))",[randomUUID(),threadId,manager,`History message ${n}`,n]);
 const first=(await call(handler,{query:{threadId}})).body;assert.equal(first.messages.length,100);assert.ok(first.nextCursor);
 const next=(await call(handler,{query:{threadId,before:first.nextCursor}})).body;assert.equal(next.messages.length,8);assert.equal(next.nextCursor,null);assert.equal(new Set([...first.messages,...next.messages].map(m=>m.id)).size,108);
 const hidden=(await pg.query("SELECT id FROM communication_messages WHERE visibility='internal' AND thread_id=$1",[threadId])).rows[0].id;
 assert.deepEqual((await call(handler,{query:{threadId,before:hidden}})).body.messages,[]);
});
test('ownership reassignment immediately denies old staff reads, writes and operation replay',async()=>{
 await pg.query('UPDATE customer_admin_assignments SET owner_id=$1,revision=revision+1 WHERE user_id=$2',[otherManager,customer]);
 assert.equal((await staffRead({threadId})).status,404);assert.equal((await staffWrite('thread.create',{subject:'Old owner attempt',message:'Not allowed'})).status,404);
 assert.equal((await staffRead({threadId},otherManager)).status,200);assert.equal((await staffRead({threadId},superAdmin)).status,200);
});
test('outbox failure rolls back public messages, notices and audit events atomically',async()=>{
 await pg.exec("CREATE FUNCTION fail_communication_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type IN ('secure_message','account_notice') THEN RAISE EXCEPTION 'communication notice unavailable'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fail_communication_mail BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_communication_mail();");
 try{
  const id=randomUUID();assert.equal((await staffWrite('thread.create',{requestId:id,subject:'Rollback thread',message:'Must roll back'},superAdmin)).status,500);
  for(const table of ['communication_threads','communication_messages','communication_events'])assert.equal((await pg.query(`SELECT count(*) FROM ${table} WHERE id=$1`,[id])).rows[0].count,0);
  const notice=randomUUID();assert.equal((await staffWrite('notice.publish',{requestId:notice,title:'Rollback notice',body:'Must roll back'},superAdmin)).status,500);assert.equal((await pg.query('SELECT count(*) FROM customer_notices WHERE id=$1',[notice])).rows[0].count,0);
 }finally{await pg.exec('DROP TRIGGER fail_communication_mail ON email_outbox; DROP FUNCTION fail_communication_mail();');}
 for(const table of ['communication_messages','communication_events'])await assert.rejects(pg.exec(`DELETE FROM ${table}`),/immutable/);
});
test('audit filters and keyset pages return safe searchable metadata only',async()=>{
 for(let n=0;n<105;n++)await pg.query("INSERT INTO security_events(id,user_id,action,created_at) VALUES($1,$2,'audit.pagination',now())",[randomUUID(),superAdmin]);
 const read=query=>call(adminHandler,{user:superAdmin,query:{view:'audit',...query}});
 const first=await read({source:'security',search:'pagination',actor:superAdmin});assert.equal(first.status,200);assert.equal(first.body.events.length,100);assert.ok(first.body.nextCursor);
 const next=await read({source:'security',search:'pagination',actor:superAdmin,before:first.body.nextCursor});assert.equal(next.body.events.length,5);assert.equal(new Set([...first.body.events,...next.body.events].map(e=>e.id)).size,105);
 const communications=await read({source:'communication'});assert.ok(communications.body.events.length>0);assert.ok(communications.body.events.every(e=>e.payload===undefined));assert.equal(JSON.stringify(communications.body).includes('INTERNAL-ONLY'),false);
 for(const query of [{source:'unknown'},{from:'0000-01-01'},{from:'2026-02-30'},{from:'2026-12-01',to:'2026-01-01'},{actor:'invalid'},{before:'invalid'}])assert.equal((await read(query)).status,400);
 assert.equal((await call(adminHandler,{user:otherManager,query:{view:'audit'}})).status,403);
});

test('audit preserves sub-millisecond boundaries and includes reward decisions and reversals without private notes',async()=>{
 const marker='audit.precision.boundary';
 for(let n=0;n<105;n++)await pg.query("INSERT INTO security_events(id,user_id,action,created_at) VALUES($1,$2,$3,'2026-01-01T00:00:00Z'::timestamptz+($4*interval '1 microsecond'))",[randomUUID(),superAdmin,marker,n]);
 const read=query=>call(adminHandler,{user:superAdmin,query:{view:'audit',...query}});
 const first=await read({source:'security',search:marker}),second=await read({source:'security',search:marker,before:first.body.nextCursor});
 assert.equal(first.body.events.length,100);assert.equal(second.body.events.length,5);assert.equal(new Set([...first.body.events,...second.body.events].map(e=>e.id)).size,105);
 const reward=randomUUID();await pg.query("INSERT INTO promotion_rewards(id,kind,subject_id,user_id,amount_cents) VALUES($1,'signup',$2,$2,1)",[reward,other]);
 await pg.query("INSERT INTO promotion_decisions(reward_id,actor_id,decision,note,created_at) VALUES($1,$2,'approved','private decision note','2026-01-01T00:00:01.123456Z')",[reward,superAdmin]);
 await pg.query("INSERT INTO promotion_reward_reversals(reward_id,actor_id,reason,created_at) VALUES($1,$2,'private reversal reason','2026-01-01T00:00:01.123456Z')",[reward,superAdmin]);
 const decisions=await read({source:'reward_decision'}),reversals=await read({source:'reward_reversal'});
 assert.ok(decisions.body.events.some(e=>e.id===reward&&e.action==='reward.approved'));assert.ok(reversals.body.events.some(e=>e.id===reward&&e.action==='reward.reversed'));assert.doesNotMatch(JSON.stringify([decisions.body,reversals.body]),/private decision note|private reversal reason/);
 for(const source of ['payout_prepared','payout_access','payout_sent','payout_completed','payout_failed','payout_refunded','destination_access','reward_settings','team','contact_settings'])assert.equal((await read({source})).status,200,source);
 const invalid=Buffer.from(JSON.stringify({id:reward,source:'reward_decision',created_at:'2026-02-30T00:00:00.123456Z'})).toString('base64url');assert.equal((await read({before:invalid})).status,400);
});

test('conversation directory pages are stable and customer-scoped',async()=>{
 for(let n=0;n<105;n++)await pg.query("INSERT INTO communication_threads(id,user_id,subject,created_at) VALUES($1,$2,$3,now()+($4*interval '1 minute'))",[randomUUID(),customer,`Past conversation ${n}`,n]);
 await pg.query("INSERT INTO communication_threads(id,user_id,subject) VALUES($1,$2,'Other private conversation')",[randomUUID(),other]);
 const first=(await call(handler)).body;assert.equal(first.threads.length,100);assert.ok(first.nextThreadCursor);
 const next=(await call(handler,{query:{threadsBefore:first.nextThreadCursor}})).body;assert.equal(next.threads.length,6);assert.equal(next.nextThreadCursor,null);assert.equal(new Set([...first.threads,...next.threads].map(t=>t.id)).size,106);
 assert.equal(JSON.stringify([...first.threads,...next.threads]).includes('Other private'),false);
 assert.equal((await call(handler,{query:{threadsBefore:'invalid'}})).status,400);
});
