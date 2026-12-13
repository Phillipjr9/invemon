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
const {default:handler}=await import('../server/routes/activity.mjs');
const user=randomUUID(),other=randomUUID(),account=randomUUID(),custody=randomUUID(),destination=randomUUID(),withdrawal=randomUUID(),token='a'.repeat(64),otherToken='b'.repeat(64);
await pg.query("INSERT INTO app_users(id,email,password_hash) VALUES($1,'activity@example.com','not-a-login'),($2,'other@example.com','not-a-login')",[user,other]);
for(const [u,t]of [[user,token],[other,otherToken]])await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(t).digest('hex'),u]);
let calls=0;
async function call({data,auth=token,url='/api/activity',origin='https://invemon.example'}={}){let status=200,body;await handler({url,method:data?'POST':'GET',body:data,headers:{cookie:auth?`__Host-invemon-session=${auth}`:'',origin,'content-type':'application/json','x-forwarded-for':`192.0.2.${++calls}`}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};}
test('feed requires authentication and validates query selectors/cursors',async()=>{
 assert.equal((await call({auth:''})).status,401);assert.deepEqual((await call()).body.entries,[]);assert.equal((await call({url:'/api/activity?before=invalid'})).status,400);assert.equal((await call({url:'/api/activity?view=secrets'})).status,400);
});
test('unifies durable journal/request/review events without internal notes or fake payments',async()=>{
 await pg.exec("INSERT INTO ledger_assets VALUES('USD:BANK',2)");await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD:BANK','customer_liability',$2),($3,'USD:BANK','custody',NULL)",[account,user,custody]);
 await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'PRIVATE-POSTING-KEY','PRIVATE-EVIDENCE',JSON.stringify([{accountId:account,asset:'USD:BANK',units:'-900719925474099312'},{accountId:custody,asset:'USD:BANK',units:'900719925474099312'}])]);
 await pg.query("INSERT INTO withdrawal_destinations(id,user_id,kind,asset,label,masked,encrypted_details) VALUES($1,$2,'ach','USD:BANK','PRIVATE-LABEL','PRIVATE-MASK','PRIVATE-CIPHERTEXT')",[destination,user]);
 await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[withdrawal,user,account,destination,'1000','timeline-test']);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),withdrawal,other,'approved','PRIVATE-NOTE']);
 const data=(await call({url:'/api/activity?view=inbox'})).body;assert.equal(data.entries.length,3);assert.equal(data.unreadCount,'3');assert.equal(data.entries.find(e=>e.kind==='accounting').amounts[0].units,'900719925474099312');
 assert.equal(data.entries.find(e=>e.kind==='withdrawal_approved').description,'Funds remain reserved. Approval is not payment.');
 for(const secret of ['PRIVATE-','actor_id','account_id','password_hash'])assert.equal(JSON.stringify(data).includes(secret),false);
 assert.deepEqual((await call({auth:otherToken})).body.entries,[]);
});
test('read state is owner-only and persistent; read-all does not read future events',async()=>{
 const id=`withdrawal:${withdrawal}`;
 assert.equal((await call({auth:otherToken,data:{action:'read',id}})).status,404);
 assert.equal((await call({data:{action:'read',id},origin:'https://evil.example'})).status,403);
 assert.equal((await call({data:{action:'read',id}})).status,200);assert.equal((await call({data:{action:'read',id}})).status,200);
 assert.equal((await call({url:'/api/activity?view=inbox'})).body.unreadCount,'2');
 await call({data:{action:'read-all'}});assert.equal((await call({url:'/api/activity?view=inbox'})).body.unreadCount,'0');
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,1,$4,$5)',[randomUUID(),withdrawal,other,'rejected','PRIVATE-NOTE']);
 const data=(await call({url:'/api/activity?view=inbox'})).body;assert.equal(data.unreadCount,'1');assert.equal(data.entries.find(e=>e.kind==='withdrawal_rejected').read,false);
});
test('cancellation has one distinct event and is never reported as a payment',async()=>{
 const id=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,destination,'100','cancel-test']);await pg.query('SELECT cancel_customer_withdrawal($1,$2)',[id,user]);
 const entries=(await call()).body.entries;assert.equal(entries.filter(e=>e.kind==='withdrawal_cancelled').length,1);assert.equal(entries.some(e=>e.kind==='paid'),false);
});
test('stable cursor pagination is owner-scoped with no duplicate events',async()=>{
 for(let i=0;i<35;i++)await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),`page-${i}`,`PRIVATE-EVIDENCE-${i}`,JSON.stringify([{accountId:account,asset:'USD:BANK',units:'-1'},{accountId:custody,asset:'USD:BANK',units:'1'}])]);
 const first=(await call()).body;assert.equal(first.entries.length,30);assert.ok(first.nextCursor);
 const second=(await call({url:`/api/activity?before=${encodeURIComponent(first.nextCursor)}`})).body;assert.ok(second.entries.length>0);const ids=[...first.entries,...second.entries].map(e=>e.id);assert.equal(ids.length,new Set(ids).size);
 assert.deepEqual((await call({auth:otherToken,url:`/api/activity?before=${first.nextCursor}`})).body.entries,[]);
 assert.deepEqual((await call({url:`/api/activity?before=journal:${randomUUID()}`})).body.entries,[]);
});
test('manual bank payout outcomes are owner-only timeline events, not independently verified receipts',async()=>{
 const sent=randomUUID(),failed=randomUUID(),unsent=randomUUID();
 for(const id of [sent,failed,unsent]){
  await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,destination,'100',randomUUID()]);
  await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,other,'approved','PRIVATE-REVIEW']);
  await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[id,other]);
 }
 for(const id of [sent,failed])await pg.query('SELECT record_manual_withdrawal_sent($1,$2,$3,$4)',[id,other,'PRIVATE-TRANSFER-'+id,custody]);
 await pg.query('SELECT record_withdrawal_completion($1,$2,$3)',[sent,other,'PRIVATE-EVIDENCE']);
 await pg.query('SELECT record_withdrawal_failure($1,$2,$3,$4,$5)',[failed,other,'Customer-safe reason',false,null]);
 await pg.query('SELECT record_withdrawal_refund($1,$2,$3)',[failed,other,'PRIVATE-RETURN']);
 await pg.query('SELECT record_withdrawal_failure($1,$2,$3,$4,$5)',[unsent,other,'Unsent reason',true,'PRIVATE-UNSENT']);
 const events=(await pg.query("SELECT * FROM customer_activity_events WHERE user_id=$1 AND id LIKE 'payout-%'",[user])).rows;
 assert.equal(events.length,7);assert.equal(events.find(e=>e.id===`payout-sent:${sent}`).description,'A manual transfer was recorded as sent. Receipt has not been independently verified.');
 assert.match(events.find(e=>e.id===`payout-completed:${sent}`).description,/not independent proof/);
 assert.match(events.find(e=>e.id===`payout-refund:${failed}`).description,/ledger debit reversed/);
 assert.match(events.find(e=>e.id===`payout-refund:${unsent}`).description,/released/);
 assert.ok(!JSON.stringify(events).includes('PRIVATE-'));assert.ok(!JSON.stringify(events).includes('Customer-safe reason'));
 const id=`payout-sent:${sent}`;assert.equal((await call({auth:otherToken,data:{action:'read',id}})).status,404);
 assert.equal((await call({data:{action:'read',id}})).status,200);assert.equal((await call({data:{action:'read',id}})).status,200);
 assert.equal((await call({auth:otherToken,url:`/api/activity?before=${id}`})).body.entries.length,0);
});
test('manual crypto payout exposes the same owner-scoped status without wallet or transfer details',async()=>{
 const cryptoAccount=randomUUID(),cryptoCustody=randomUUID(),wallet=randomUUID(),id=randomUUID();
 await pg.query("INSERT INTO ledger_assets VALUES('BTC:BITCOIN',8)");
 await pg.query("INSERT INTO ledger_accounts VALUES($1,'BTC:BITCOIN','customer_liability',$2),($3,'BTC:BITCOIN','custody',NULL)",[cryptoAccount,user,cryptoCustody]);
 await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'crypto-credit','crypto-evidence',JSON.stringify([{accountId:cryptoAccount,asset:'BTC:BITCOIN',units:'-1000'},{accountId:cryptoCustody,asset:'BTC:BITCOIN',units:'1000'}])]);
 await pg.query("INSERT INTO withdrawal_destinations(id,user_id,kind,asset,label,masked,encrypted_details) VALUES($1,$2,'crypto','BTC:BITCOIN','wallet','PRIVATE-WALLET-MASK','PRIVATE-WALLET-CIPHERTEXT')",[wallet,user]);
 await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,cryptoAccount,wallet,'100',randomUUID()]);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,other,'approved','PRIVATE-NOTE']);
 await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[id,other]);
 await pg.query('SELECT record_manual_withdrawal_sent($1,$2,$3,$4)',[id,other,'PRIVATE-TX-HASH',cryptoCustody]);
 const event=(await call()).body.entries.find(e=>e.id===`payout-sent:${id}`);
 assert.ok(event);assert.equal(event.destination,'withdrawals');assert.match(event.description,/not been independently verified/);assert.ok(!JSON.stringify(event).includes('PRIVATE-'));
 assert.equal((await call({auth:otherToken,data:{action:'read',id:event.id}})).status,404);
});

test('timeline filters use owner-scoped UTC date ranges and stable category pagination',async()=>{
 for(const url of ['/api/activity?category=bogus','/api/activity?from=2026-02-30','/api/activity?from=0000-01-01','/api/activity?from=2027-01-01&to=2026-01-01','/api/activity?view=inbox&category=withdrawals'])assert.equal((await call({url})).status,400);
 assert.deepEqual((await call({url:'/api/activity?from=2100-01-01&to=2100-01-01'})).body.entries,[]);
 const today=new Date().toISOString().slice(0,10);
 const page=(await call({url:`/api/activity?category=accounting&from=${today}&to=${today}`})).body;
 assert.equal(page.entries.length,30);assert.ok(page.entries.every(e=>e.kind==='accounting'));assert.ok(page.nextCursor);
 const second=(await call({url:`/api/activity?category=accounting&from=${today}&to=${today}&before=${page.nextCursor}`})).body;
 const ids=[...page.entries,...second.entries].map(e=>e.id);assert.equal(ids.length,new Set(ids).size);assert.ok(second.entries.every(e=>e.kind==='accounting'));
 assert.deepEqual((await call({auth:otherToken,url:`/api/activity?category=accounting&before=${page.nextCursor}`})).body.entries,[]);
 const withdrawals=(await call({url:'/api/activity?category=withdrawals'})).body.entries;assert.ok(withdrawals.length);assert.ok(withdrawals.every(e=>e.kind.startsWith('withdrawal_')));
 const events=(await call({url:'/api/activity?category=events'})).body.entries;assert.ok(events.length);assert.ok(events.every(e=>e.kind!=='accounting'));
});
test('support updates appear only to their owner and exclude private messages',async()=>{
 const ticket=randomUUID(),publicId=randomUUID(),internalId=randomUUID();
 await pg.query("INSERT INTO support_requests(id,user_id,subject,message) VALUES($1,$2,'Help with account','Question about my account')",[ticket,user]);
 await pg.query("INSERT INTO support_messages(id,request_id,actor_id,actor_role,visibility,message) VALUES($1,$2,$3,'staff','public','PRIVATE-PUBLIC-CONTENT'),($4,$2,$3,'staff','internal','PRIVATE-INTERNAL-NOTE')",[publicId,ticket,other,internalId]);
 const events=(await call({url:'/api/activity?category=communications'})).body.entries;const item=events.find(e=>e.id===`support:${publicId}`);
 assert.ok(item);assert.equal(item.destination,'support');assert.equal(item.reference,ticket);assert.ok(!JSON.stringify(events).includes('PRIVATE-'));assert.ok(!events.some(e=>e.id===`support:${internalId}`));
 assert.equal((await call({auth:otherToken,data:{action:'read',id:item.id}})).status,404);assert.equal((await call({data:{action:'read',id:item.id}})).status,200);
});
test('transaction feed excludes messages and account updates before pagination',async()=>{
 const first=(await call({url:'/api/activity?category=transactions'})).body;
 assert.ok(first.entries.length);assert.ok(first.entries.every(e=>e.kind==='accounting'||e.kind.startsWith('withdrawal_')));
 assert.ok(first.nextCursor);
 const second=(await call({url:`/api/activity?category=transactions&before=${encodeURIComponent(first.nextCursor)}`})).body;
 assert.ok(second.entries.every(e=>e.kind==='accounting'||e.kind.startsWith('withdrawal_')));
 const ids=[...first.entries,...second.entries].map(e=>e.id);assert.equal(ids.length,new Set(ids).size);
 assert.deepEqual((await call({auth:otherToken,url:'/api/activity?category=transactions'})).body.entries,[]);
 assert.equal((await call({url:'/api/activity?view=inbox&category=transactions'})).status,400);
});
