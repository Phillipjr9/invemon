import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
const sql=(parts,...values)=>pg.query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values).then(r=>r.rows);
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';
const {hashPassword}=await import('../server/core.mjs');
const {default:handler}=await import('../server/routes/admin.mjs');
const admin=randomUUID(),limited=randomUUID(),customer=randomUUID(),customerToken='b'.repeat(64),password='Admin test password only!',token='a'.repeat(64),staffToken='c'.repeat(64);
await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,'admin@example.com',$2,now(),'secret'),($3,'limited@example.com',$2,now(),'secret'),($4,'customer@example.com','not-a-login',now(),NULL)",[admin,await hashPassword(password),limited,customer]);
for(const [id,t]of [[admin,token],[limited,staffToken],[customer,customerToken]])await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(t).digest('hex'),id]);
process.env.SUPER_ADMIN_IDS=admin;
await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"deposits\"]',1,$2)",[limited,admin]);
let calls=0;
async function call({method='POST',query={},data,auth=token,origin='https://invemon.example'}={}){let status=200,body;await handler({method,query,body:data,headers:{'x-forwarded-for':`192.0.2.${++calls}`,cookie:auth?`__Host-invemon-session=${auth}`:'',origin,'content-type':'application/json'}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};}
const base=()=>({action:'generate-activity',id:randomUUID(),customerId:customer,cadence:'daily',perPeriod:2,startDate:'2026-01-01',endDate:'2026-01-05',seed:'qa-seed',reason:'Ledger history for QA review',evidenceRef:`gen-${randomUUID()}`,currentPassword:password,acknowledged:true});
const today=()=>new Date().toISOString().slice(0,10);
const recent=()=>{const d=new Date();d.setUTCDate(d.getUTCDate()-4);return d.toISOString().slice(0,10);};

test('generation is disabled until the server flag is set',async()=>{
 delete process.env.ADMIN_ACTIVITY_GENERATOR_ENABLED;
 assert.equal((await call({data:base()})).status,503);
 const view=await call({method:'GET',query:{view:'customer-workspace',id:customer}});
 assert.equal(view.status,200);assert.equal(view.body.generatorEnabled,false);
 process.env.ADMIN_ACTIVITY_GENERATOR_ENABLED='true';
});

test('permissions, origin, password and acknowledgement are enforced',async()=>{
 const enabled=base();
 assert.equal((await call({data:enabled,auth:customerToken})).status,403,'customers cannot generate');
 assert.equal((await call({data:enabled,auth:staffToken})).status,403,'staff without customers permission cannot generate');
 assert.equal((await call({data:enabled,origin:'https://evil.example'})).status,403);
 assert.equal((await call({data:{...enabled,currentPassword:'wrong'}})).status,401);
 assert.equal((await call({data:{...enabled,acknowledged:false}})).status,400);
 assert.equal((await call({data:{...enabled,evidenceRef:''}})).status,400);
 assert.equal((await call({method:'GET',query:{view:'customer-workspace',id:customer},auth:staffToken})).status,403);
});

test('dates, cadence and per-period limits are validated server-side',async()=>{
 for(const patch of [
  {cadence:'yearly'},{perPeriod:0},{perPeriod:6},{startDate:'2026-02-01',endDate:'2026-01-05'},
  {startDate:'not-a-date'},{endDate:'2999-01-01'},{reason:'short'},{endDate:'2015-01-01',startDate:'2014-01-01'},
 ])assert.equal((await call({data:{...base(),...patch}})).status,400,JSON.stringify(patch));
 const tooMany={...base(),cadence:'daily',perPeriod:5,startDate:'2020-01-01',endDate:today()};
 assert.equal((await call({data:tooMany})).status,400);
});

test('a run posts balanced journals, is idempotent and never implies a payment',async()=>{
 const payload={...base(),startDate:recent(),endDate:today(),cadence:'daily',perPeriod:1};
 const before=(await pg.query("SELECT count(*)::int n FROM ledger_journals")).rows[0].n;
 const result=await call({data:payload});
 assert.equal(result.status,200);
 assert.equal(result.body.generated,true);
 assert.equal(result.body.count,5);
 assert.match(result.body.notice,/No external payment/i);
 assert.equal((await pg.query("SELECT count(*)::int n FROM ledger_journals")).rows[0].n,before+5);
 const sums=await pg.query("SELECT asset,sum(units)::text total FROM ledger_entries WHERE journal_id=ANY($1::uuid[]) GROUP BY asset",[result.body.entries.map(e=>e.journalId)]);
 assert.deepEqual(sums.rows,[{asset:'USD',total:'0'}],'every generated journal must balance');
 const retry=await call({data:payload});
 assert.equal(retry.status,200);assert.deepEqual(retry.body.entries,result.body.entries);
 assert.equal((await pg.query('SELECT count(*)::int n FROM admin_activity_generations')).rows[0].n,1);
 assert.equal((await call({data:{...payload,endDate:payload.startDate}})).status,409,'reusing a request with different details is refused');
});

test('generated entries are labelled in the customer activity feed',async()=>{
 const activity=await call({method:'GET',query:{view:'customer-workspace',id:customer}});
 assert.equal(activity.status,200);
 assert.ok(activity.body.generations.length>=1);
 const generation=activity.body.generations[0];
 assert.equal(generation.cadence,'daily');
 assert.ok(generation.entries.every(e=>e.merchant&&e.category));
 const events=await pg.query("SELECT title,description FROM customer_activity_events WHERE user_id=$1 AND kind='accounting'",[customer]);
 assert.ok(events.rows.length>=5);
 assert.ok(events.rows.every(e=>e.title&&!/simulat/i.test(e.title)&&/generated by an administrator/.test(e.description)));
});

test('immutable audit rows and evidence uniqueness are enforced',async()=>{
 await assert.rejects(pg.exec('UPDATE admin_activity_generations SET reason=$$rewritten$$'),/immutable/);
 await assert.rejects(pg.exec('DELETE FROM admin_activity_generator_entries'),/immutable/);
 const generation=(await pg.query('SELECT evidence_ref FROM admin_activity_generations LIMIT 1')).rows[0];
 assert.equal((await call({data:{...base(),evidenceRef:generation.evidence_ref}})).status,409);
 assert.ok((await pg.query("SELECT 1 FROM security_events WHERE action='admin.customer.activity_generated' AND user_id=$1",[admin])).rows.length);
});

test('staff accounts and the acting administrator cannot be targets',async()=>{
 assert.equal((await call({data:{...base(),customerId:limited}})).status,403);
 assert.equal((await call({data:{...base(),customerId:admin}})).status,403);
 assert.equal((await call({data:{...base(),customerId:randomUUID()}})).status,404);
});

test('monthly cadence anchors on the calendar month end',async()=>{
 const result=await call({data:{...base(),cadence:'monthly',perPeriod:1,startDate:'2025-01-31',endDate:'2025-04-30'}});
 assert.equal(result.status,200);
 assert.deepEqual(result.body.entries.map(e=>new Date(e.occurredAt).toISOString().slice(0,10)),['2025-01-31','2025-02-28','2025-03-31','2025-04-30']);
});
