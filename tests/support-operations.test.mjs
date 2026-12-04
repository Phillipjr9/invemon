import policyBundle from '../shared/legal-policies.json' with {type:'json'};
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const pg = new PGlite();
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL('../db/'+file,import.meta.url),'utf8'));
function query(text, values=[]) {
 return { text, values, then(resolve,reject) { return pg.query(text,values).then(result=>result.rows).then(resolve,reject); } };
}
function sql(parts,...values){return query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);}
sql.transaction=async statements=>pg.transaction(async tx=>{const results=[];for(const s of statements)results.push((await tx.query(s.text,s.values)).rows);return results;});
// These fixtures exercise generic account behaviour; keep the promotional
// bonus off so accounts stay ledger-free (bonus retention is covered by
// tests/promotions.test.mjs).
await pg.query("UPDATE promotion_settings SET signup_enabled=false,referral_enabled=false,revision=2");
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';
const {default:auth}=await import('../server/routes/account.mjs');
const {default:support}=await import('../server/routes/support.mjs');
const {default:health}=await import('../server/routes/health.mjs');
const {default:maintenance}=await import('../server/routes/maintenance.mjs');
async function call(handler,{method='POST',data,cookie,origin='https://invemon.example',ip='1.2.3.4',query={},authorization}={}){
 const headers={};let status=200,value;
 await handler({method,body:data,query,headers:{origin,cookie,authorization,'content-type':'application/json','x-forwarded-for':ip}},{setHeader(k,v){headers[k.toLowerCase()]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});
 return {status,value,headers,cookie:headers['set-cookie']?.split(';')[0]};
}
let owner,other,agent,id,revision;
const password='a long unique password!';
test('support requires sessions, isolates owners and ignores client role claims',async()=>{
 owner=await call(auth,{data:{action:'register',policyVersion:policyBundle.version,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,name:'Owner',email:'owner@example.com',password}});
 other=await call(auth,{data:{action:'register',policyVersion:policyBundle.version,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,name:'Other',email:'other@example.com',password}});
 agent=await call(auth,{data:{action:'register',policyVersion:policyBundle.version,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,name:'Agent',email:'agent@example.com',password}});
 const created=await call(auth,{cookie:owner.cookie,data:{action:'support',subject:'Cannot save workspace',message:'My sample workspace save failed.'}});id=created.value.id;
 assert.equal((await call(support,{method:'GET'})).status,401);
 assert.equal((await call(support,{method:'GET',cookie:other.cookie,query:{id}})).status,404);
 assert.deepEqual((await call(support,{method:'GET',cookie:other.cookie})).value.tickets,[]);
 const mine=await call(support,{method:'GET',cookie:owner.cookie,query:{id}});revision=mine.value.ticket.revision;
 assert.equal(mine.value.staff,false);assert.equal(revision,1);
 assert.equal((await call(support,{cookie:owner.cookie,data:{action:'status',id,revision,status:'closed',role:'staff'}})).status,403);
 assert.equal((await call(support,{method:'GET',cookie:owner.cookie,query:{id:"x' OR 1=1"}})).status,400);
 assert.equal((await call(support,{cookie:owner.cookie,origin:'https://evil.example',data:{action:'reply',id,revision,message:'hi'}})).status,403);
});
test('staff access is an explicit UUID allowlist plus verified account, never email/profile',async()=>{
 process.env.SUPPORT_AGENT_IDS='owner@example.com,*,not-a-uuid';
 assert.equal((await call(support,{method:'GET',cookie:agent.cookie})).value.staff,false);
 process.env.SUPPORT_AGENT_IDS=agent.value.account.serverUserId;
 assert.equal((await call(support,{method:'GET',cookie:agent.cookie})).value.staff,false);
 await pg.query('UPDATE app_users SET email_verified_at=now() WHERE id=$1',[agent.value.account.serverUserId]);
 assert.equal((await call(support,{method:'GET',cookie:agent.cookie})).value.staff,false);
 await pg.query("UPDATE app_users SET mfa_secret='test-encrypted-secret' WHERE id=$1",[agent.value.account.serverUserId]);
 await pg.query('UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1',[agent.value.account.serverUserId]);
 const list=await call(support,{method:'GET',cookie:agent.cookie});assert.equal(list.value.staff,true);assert.equal(list.value.tickets.length,1);assert.equal(list.value.tickets[0].customer_email,'owner@example.com');
});
test('staff writes require password; internal notes are hidden from customers and exports',async()=>{
 const note={action:'reply',id,revision,message:'Internal diagnostic: never expose',visibility:'internal'};
 assert.equal((await call(support,{cookie:agent.cookie,data:note})).status,401);
 const written=await call(support,{cookie:agent.cookie,data:{...note,currentPassword:password}});assert.equal(written.status,200);revision=written.value.ticket.revision;
 const internal=await call(support,{method:'GET',cookie:agent.cookie,query:{id}});assert.equal(internal.value.messages.length,1);
 const customer=await call(support,{method:'GET',cookie:owner.cookie,query:{id}});assert.deepEqual(customer.value.messages,[]);
 const exported=await call(auth,{cookie:owner.cookie,data:{action:'export'}});assert.equal(JSON.stringify(exported.value).includes('Internal diagnostic'),false);
 assert.equal((await call(support,{cookie:owner.cookie,data:{...note,revision}})).status,403);
 assert.equal((await call(support,{cookie:other.cookie,data:{...note,visibility:'public',revision}})).status,404);
});
test('ticket writes are atomic, revision checked and status constrained',async()=>{
 const stale=await call(support,{cookie:agent.cookie,data:{action:'reply',id,revision:1,message:'Stale note',currentPassword:password}});assert.equal(stale.status,409);
 assert.equal((await pg.query('SELECT * FROM support_messages')).rows.length,1);
 assert.equal((await call(support,{cookie:agent.cookie,data:{action:'status',id,revision,status:'invented',currentPassword:password}})).status,400);
 assert.equal((await pg.query("SELECT count(*)::int n FROM email_outbox WHERE event_key LIKE 'support-reply:%'")).rows[0].n,0);
 const publicReply=await call(support,{cookie:agent.cookie,data:{action:'reply',id,revision,message:'Please try again. <script>not executable</script>',currentPassword:password}});assert.equal(publicReply.status,200);assert.equal(publicReply.value.ticket.status,'waiting');revision=publicReply.value.ticket.revision;
 const notices=(await pg.query("SELECT user_id,type,payload FROM email_outbox WHERE event_key LIKE 'support-reply:%'")).rows;assert.equal(notices.length,1);assert.equal(notices[0].user_id,owner.value.account.serverUserId);assert.equal(notices[0].type,'secure_message');assert.equal(notices[0].payload.context,'support');assert.ok(!JSON.stringify(notices).includes('Please try again'));
 const {renderEmail}=await import('../server/email-templates.mjs');const rendered=renderEmail(notices[0].type,notices[0].payload,'https://invemon.example');assert.match(rendered.text,/support request has a reply/i);assert.match(rendered.text,/#support/);assert.ok(!rendered.text.includes('Please try again'));
 let result=await call(support,{cookie:agent.cookie,data:{action:'status',id,revision,status:'closed',currentPassword:password}});assert.equal(result.status,200);revision=result.value.ticket.revision;
 result=await call(support,{cookie:owner.cookie,data:{action:'reply',id,revision,message:'Still having trouble.'}});assert.equal(result.status,200);assert.equal(result.value.ticket.status,'open');revision=result.value.ticket.revision;
 const messages=(await call(support,{method:'GET',cookie:owner.cookie,query:{id}})).value.messages;assert.equal(messages.length,3);assert.ok(messages.some(m=>m.actor_role==='staff'&&m.message==='Support status updated to closed.'));
 assert.equal((await pg.query("SELECT count(*)::int n FROM email_outbox WHERE event_key LIKE 'support-reply:%'")).rows[0].n,1);
 const activity=(await pg.query("SELECT * FROM customer_activity_events WHERE user_id=$1 AND kind='support_update'",[owner.value.account.serverUserId])).rows;assert.equal(activity.length,2);assert.ok(!JSON.stringify(activity).includes('Please try again'));assert.ok(!JSON.stringify(activity).includes('Internal diagnostic'));
 const events=(await pg.query("SELECT * FROM security_events WHERE action LIKE 'support.%'")).rows;assert.equal(events.length,4);
 delete process.env.SUPPORT_AGENT_IDS;
 assert.equal((await call(support,{method:'GET',cookie:agent.cookie,query:{id}})).status,404);
});
test('protected readiness reports schema and configuration, not credentials',async()=>{
 delete process.env.OPS_SECRET;
 assert.equal((await call(health,{method:'GET'})).status,503);
 process.env.OPS_SECRET='operations-secret-at-least-32-characters';process.env.MFA_ENCRYPTION_KEY='c'.repeat(64);
 assert.equal((await call(health,{method:'GET'})).status,401);
 assert.equal((await call(health,{method:'GET',authorization:'Bearer wrong'})).status,401);
 const authorization=`Bearer ${process.env.OPS_SECRET}`;
 const ready=await call(health,{method:'GET',authorization});assert.equal(ready.status,200);assert.equal(ready.value.databaseReachable,true);assert.equal(ready.value.liveMoney,undefined);assert.equal(ready.value.configuration.internalTradingEnabled,process.env.INTERNAL_TRADING_ENABLED==='true');assert.equal(ready.value.configuration.balanceAdjustmentsEnabled,process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED==='true');assert.equal(JSON.stringify(ready.value).includes(process.env.OPS_SECRET),false);
 assert.equal((await call(health,{authorization})).status,405);
 await pg.exec('ALTER TABLE support_messages RENAME TO support_messages_hidden');
 const missing=await call(health,{method:'GET',authorization});assert.equal(missing.status,503);assert.deepEqual(missing.value.schema.missingTables,['support_messages']);
 await pg.exec('ALTER TABLE support_messages_hidden RENAME TO support_messages');
});
test('cleanup defaults to dry-run, requires explicit enablement, only removes expired transient records',async()=>{
 const authorization=`Bearer ${process.env.OPS_SECRET}`,uid=owner.value.account.serverUserId;
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at) VALUES ('expired-session',$1,now()-interval '1 minute')",[uid]);
 await pg.query("INSERT INTO account_action_tokens(user_id,purpose,token_hash,expires_at) VALUES ($1,'reset','expired-token',now()-interval '1 minute')",[uid]);
 await pg.query("INSERT INTO app_rate_limits(key,hits,expires_at) SELECT 'expired-'||i,1,now()-interval '1 minute' FROM generate_series(1,1005) i");
 assert.equal((await call(maintenance,{method:'GET'})).status,401);
 const dry=await call(maintenance,{method:'GET',authorization});assert.equal(dry.value.dryRun,true);assert.deepEqual(dry.value.counts,{sessions:1,rate_limits:1000,action_tokens:1});
 assert.equal((await pg.query("SELECT * FROM app_sessions WHERE token_hash='expired-session'")).rows.length,1);
 assert.equal((await call(maintenance,{authorization,data:{execute:true}})).status,403);
 process.env.MAINTENANCE_WRITES_ENABLED='true';
 const cleaned=await call(maintenance,{authorization,data:{execute:true}});assert.equal(cleaned.status,200);assert.equal(cleaned.value.dryRun,false);assert.equal(cleaned.value.counts.rate_limits,1000);
 assert.equal((await pg.query("SELECT * FROM app_rate_limits WHERE key LIKE 'expired-%'")).rows.length,5);
 assert.equal((await call(auth,{method:'GET',cookie:owner.cookie})).value.account.email,'owner@example.com');
 assert.equal((await pg.query('SELECT * FROM support_messages')).rows.length,4);assert.equal((await pg.query('SELECT * FROM app_users')).rows.length,3);
 const defaultPost=await call(maintenance,{authorization,data:{}});assert.equal(defaultPost.value.dryRun,true);
});
test('support reply notification enqueue failure rolls back the reply and ticket revision',async()=>{
 process.env.SUPPORT_AGENT_IDS=agent.value.account.serverUserId;
 const before=(await pg.query('SELECT revision FROM support_requests WHERE id=$1',[id])).rows[0].revision;
 const messages=(await pg.query('SELECT count(*)::int n FROM support_messages WHERE request_id=$1',[id])).rows[0].n;
 await pg.exec("CREATE OR REPLACE FUNCTION reject_support_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_key LIKE 'support-reply:%' THEN RAISE EXCEPTION 'test enqueue failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER reject_support_notice BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION reject_support_notice();");
 try{const result=await call(support,{cookie:agent.cookie,data:{action:'reply',id,revision:before,message:'A reply that must roll back',currentPassword:password}});assert.equal(result.status,500);
 assert.equal((await pg.query('SELECT revision FROM support_requests WHERE id=$1',[id])).rows[0].revision,before);
 assert.equal((await pg.query('SELECT count(*)::int n FROM support_messages WHERE request_id=$1',[id])).rows[0].n,messages);
 }finally{await pg.exec('DROP TRIGGER reject_support_notice ON email_outbox; DROP FUNCTION reject_support_notice();');delete process.env.SUPPORT_AGENT_IDS;}
});
test('deleting owner removes ticket threads, including internal notes',async()=>{
 assert.equal((await call(auth,{cookie:owner.cookie,data:{action:'delete',currentPassword:password}})).status,200);
 assert.equal((await pg.query('SELECT * FROM support_requests')).rows.length,0);
 assert.equal((await pg.query('SELECT * FROM support_messages')).rows.length,0);
});

test('readiness detects financial/staff tables, columns, routines and disabled protection triggers',async()=>{
 const authorization=`Bearer ${process.env.OPS_SECRET}`;
 const read=()=>call(health,{method:'GET',authorization});
 for(const table of ['ledger_journals','staff_access','account_policy_acceptances']){
  await pg.exec(`ALTER TABLE ${table} RENAME TO ${table}_hidden`);
  try{const r=await read();assert.equal(r.status,503);assert.ok(r.value.schema.missingTables.includes(table));}finally{await pg.exec(`ALTER TABLE ${table}_hidden RENAME TO ${table}`);}
 }
 await pg.exec('ALTER TABLE funding_requests RENAME COLUMN credited_journal_id TO hidden_journal');
 try{const r=await read();assert.equal(r.status,503);assert.ok(r.value.schema.missingColumns.includes('funding_requests.credited_journal_id'));}finally{await pg.exec('ALTER TABLE funding_requests RENAME COLUMN hidden_journal TO credited_journal_id');}
 await pg.exec('ALTER FUNCTION reconcile_production_deposit(uuid,text,text,text,numeric,text) RENAME TO hidden_reconcile');
 try{const r=await read();assert.equal(r.status,503);assert.ok(r.value.schema.missingFunctions.some(n=>n.startsWith('reconcile_production_deposit(')));}finally{await pg.exec('ALTER FUNCTION hidden_reconcile(uuid,text,text,text,numeric,text) RENAME TO reconcile_production_deposit');}
 await pg.exec('ALTER TABLE funding_requests DISABLE TRIGGER funding_email');
 try{const r=await read();assert.equal(r.status,503);assert.ok(r.value.schema.missingTriggers.includes('funding_requests.funding_email'));}finally{await pg.exec('ALTER TABLE funding_requests ENABLE TRIGGER funding_email');}
 assert.equal((await read()).status,200);
});
test('customer-authorized limited Admin support is restricted to assigned customers',async()=>{
 const adminId=agent.value.account.serverUserId,customerId=other.value.account.serverUserId;
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\"]',1,$1)",[adminId]);
 await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[customerId,adminId]);
 const created=await call(auth,{cookie:other.cookie,data:{action:'support',subject:'Assigned support request',message:'Please review my account records.'}});assert.equal(created.status,201);
 const ticketId=created.value.id;
 assert.equal((await call(support,{method:'GET',cookie:agent.cookie,query:{id:ticketId}})).status,200);
 const listed=await call(support,{method:'GET',cookie:agent.cookie});assert.equal(listed.value.staff,true);assert.ok(listed.value.tickets.some(t=>t.id===ticketId));
 const reply=await call(support,{cookie:agent.cookie,data:{action:'reply',id:ticketId,revision:1,visibility:'internal',message:'Assigned account review note',currentPassword:password}});assert.equal(reply.status,200);
 await pg.query('UPDATE customer_admin_assignments SET owner_id=NULL,revision=revision+1 WHERE user_id=$1',[customerId]);
 assert.equal((await call(support,{method:'GET',cookie:agent.cookie,query:{id:ticketId}})).status,404);
 assert.deepEqual((await call(support,{method:'GET',cookie:agent.cookie})).value.tickets,[]);
 assert.equal((await call(support,{cookie:agent.cookie,data:{action:'status',id:ticketId,revision:2,status:'closed',currentPassword:password}})).status,404);
});
