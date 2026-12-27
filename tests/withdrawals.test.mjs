import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
const sql=(parts,...values)=>pg.query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values).then(r=>r.rows);
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';process.env.WITHDRAWAL_ENCRYPTION_KEY='d'.repeat(64);
const {hashPassword}=await import('../server/core.mjs');const {default:handler}=await import('../server/routes/withdrawals.mjs');
const {decryptDestination,encryptDestination,validateDestination,atomicWithdrawalAmount}=await import('../server/withdrawals.mjs');
const user=randomUUID(),other=randomUUID(),account=randomUUID(),custody=randomUUID(),password='Withdrawal test password!',token='a'.repeat(64),otherToken='b'.repeat(64);
await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,'withdraw@example.com',$2,now(),'test-secret'),($3,'other@example.com',$2,now(),'test-secret')",[user,await hashPassword(password),other]);
const {legalAcceptanceQueries}=await import('../server/legal.mjs');
// Explicit consent fixtures in the isolated test database only.
for(const uid of [user,other])for(const statement of legalAcceptanceQueries(sql,uid))await statement;
for(const [id,t]of [[user,token],[other,otherToken]])await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(t).digest('hex'),id]);
await pg.exec("INSERT INTO ledger_assets VALUES('USD:BANK',2),('BTC:BITCOIN',8)");await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD:BANK','customer_liability',$2),($3,'USD:BANK','custody',NULL)",[account,user,custody]);
await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'initial-credit','test-only',JSON.stringify([{accountId:account,asset:'USD:BANK',units:'-10000'},{accountId:custody,asset:'USD:BANK',units:'10000'}])]);
let calls=0,destination,requestId,manualWireId;
async function call(data,auth=token,origin='https://invemon.example',url){let status=200,body;await handler({method:data?'POST':'GET',url,body:data,headers:{cookie:auth?`__Host-invemon-session=${auth}`:'',origin,'content-type':'application/json','x-forwarded-for':`192.0.2.${++calls}`}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};}
const bank={action:'save-destination',kind:'ach',asset:'USD:BANK',label:'Test bank only',holder:'Test Customer',bankName:'Test bank',routing:'021000021',account:'123456789',accountType:'checking',currentPassword:password};
const request=(key,extra={})=>call({action:'request',id:destination,amount:'25.00',requestKey:key,currentPassword:password,...extra});
test('owner session, verified email, MFA and origin protect changes without password re-entry',async()=>{
 assert.equal((await call(undefined,'')).status,401);assert.deepEqual((await call()).body.requests,[]);
 assert.equal((await call(bank,token,'https://evil.example')).status,403);assert.equal((await call({...bank,currentPassword:'wrong'})).status,201);
 await pg.query('UPDATE app_users SET email_verified_at=NULL WHERE id=$1',[user]);assert.equal((await call(bank)).status,403);await pg.query('UPDATE app_users SET email_verified_at=now() WHERE id=$1',[user]);
 await pg.query('UPDATE app_sessions SET mfa_verified=false WHERE user_id=$1',[user]);assert.equal((await call(bank)).status,401);await pg.query('UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1',[user]);
});
test('bank destinations are encrypted with owner/version binding and masked on every read',async()=>{
 const saved=await call(bank);assert.equal(saved.status,201);destination=saved.body.id;
 const row=(await pg.query('SELECT * FROM withdrawal_destinations WHERE id=$1',[destination])).rows[0];assert.equal(row.encrypted_details.includes(bank.account),false);
 assert.equal(decryptDestination(row.encrypted_details,user,destination).account,bank.account);
 assert.throws(()=>decryptDestination(row.encrypted_details,other,destination));assert.throws(()=>decryptDestination(row.encrypted_details,user,randomUUID()));
 const result=await call();assert.equal(result.body.destinations[0].masked,'ACH · …6789');assert.equal(JSON.stringify(result.body).includes('encrypted_details'),false);assert.equal(JSON.stringify(result.body).includes('021000021'),false);
 assert.deepEqual((await call(undefined,otherToken)).body.destinations,[]);
 for(const command of ['DELETE FROM withdrawal_destinations','UPDATE withdrawal_destinations SET label=\'changed\'','TRUNCATE withdrawal_destinations CASCADE'])await assert.rejects(pg.exec(command),/immutable/);
});
test('validation rejects invalid bank details and amounts without rounding; wallet memo encrypts',()=>{
 assert.throws(()=>validateDestination({...bank,routing:'021000022'}));assert.throws(()=>validateDestination({...bank,asset:'BTC:BITCOIN'}));
 const crypto=validateDestination({kind:'crypto',asset:'BTC:BITCOIN',label:'Test wallet',address:'bc1qtestaddressonly',memo:'123'});assert.equal(decryptDestination(encryptDestination(crypto.details,user,destination),user,destination).memo,'123');
 assert.equal(atomicWithdrawalAmount('9007199254740993.12',2),'900719925474099312');for(const amount of ['0','-1','1e3','1.001','NaN'])assert.throws(()=>atomicWithdrawalAmount(amount,2));
});
test('submission is disabled by default and cannot select another owner destination',async()=>{
 assert.equal((await request(randomUUID())).status,503);process.env.WITHDRAWALS_ENABLED='true';
 const result=await call({action:'request',id:destination,amount:'1',requestKey:randomUUID(),currentPassword:password},otherToken);assert.equal(result.status,400);
});
const stableKey=randomUUID();
test('request atomically reserves exact funds; retries cannot create another reservation',async()=>{
 const result=await request(stableKey);assert.equal(result.status,201);requestId=result.body.id;
 assert.equal((await request(stableKey)).body.id,requestId);
 assert.equal((await request(stableKey,{amount:'30'})).status,409);
 assert.equal((await request(randomUUID(),{amount:'1000'})).status,409);
 const data=(await call()).body;assert.equal(data.accounts[0].available_units,'7500');assert.equal(data.requests[0].state,'held');assert.equal(data.requests[0].decision,'pending');
 assert.equal((await pg.query('SELECT count(*) FROM ledger_journals')).rows[0].count,1);assert.equal((await pg.query('SELECT count(*) FROM withdrawal_requests')).rows[0].count,1);
 assert.deepEqual((await call(undefined,otherToken)).body.requests,[]);
});
test('customer cancellation is owner-scoped, idempotent and releases without debit',async()=>{
 assert.equal((await call({action:'cancel',id:requestId,currentPassword:password},otherToken)).status,404);
 assert.equal((await call({action:'cancel',id:requestId,currentPassword:password})).status,200);assert.equal((await call({action:'cancel',id:requestId,currentPassword:password})).status,200);
 assert.equal((await call()).body.accounts[0].available_units,'10000');
 assert.equal((await pg.query("SELECT count(*) FROM security_events WHERE action='withdrawal.cancelled'")).rows[0].count,1);
 await assert.rejects(pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),requestId,user,'approved','Late approval']),/no longer held/);
});
test('incident pause blocks only new withdrawals and leaves holds, replays and cancellation intact',async()=>{
 const stable=randomUUID(),before=await request(stable);assert.equal(before.status,201);const held=before.body.id;
 const balance=(await pg.query('SELECT total_units,reserved_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];
 await pg.query("UPDATE incident_controls SET paused=true WHERE feature='withdrawals'");
 try{const data=(await call()).body;assert.equal(data.incidentPaused,true);assert.equal(data.submissionEnabled,false);
  const blocked=await request(randomUUID());assert.equal(blocked.status,503);assert.match(blocked.body.error,/temporarily paused/);
  assert.deepEqual((await pg.query('SELECT total_units,reserved_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0],balance);
  assert.equal((await request(stable)).body.id,held,'retry returns the existing request without creating a new hold');
  assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[held])).rows[0].state,'held');
  assert.equal((await call({action:'cancel',id:held,currentPassword:password})).status,200);
 }finally{await pg.query("UPDATE incident_controls SET paused=false WHERE feature='withdrawals'");}
});
test('missing withdrawal control fails closed without reserving funds',async()=>{
 const balance=(await pg.query('SELECT available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].available_units;
 await pg.query("DELETE FROM incident_controls WHERE feature='withdrawals'");
 try{assert.equal((await call()).body.incidentPaused,true);assert.equal((await request(randomUUID())).status,503);assert.equal((await pg.query('SELECT available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].available_units,balance);}
 finally{await pg.query("INSERT INTO incident_controls(feature) VALUES('withdrawals')");}
});
test('approved requests cannot be cancelled; rejection is visible without private admin note',async()=>{
 const id=(await request(randomUUID())).body.id;
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,user,'approved','PRIVATE ADMIN NOTE']);
 assert.equal((await call({action:'cancel',id,currentPassword:password})).status,409);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,1,$4,$5)',[randomUUID(),id,user,'rejected','PRIVATE ADMIN NOTE']);
 const data=(await call()).body;assert.equal(data.requests.find(r=>r.id===id).decision,'rejected');assert.equal(JSON.stringify(data).includes('PRIVATE ADMIN NOTE'),false);assert.equal(data.accounts[0].available_units,'10000');
});
test('request identity includes destination and immutable requests preserve snapshots',async()=>{
 const second=(await call({...bank,label:'Second bank'})).body.id;assert.equal((await request(stableKey,{id:second})).status,409);
 await assert.rejects(pg.exec('DELETE FROM withdrawal_requests'),/immutable/);
 const foreign=randomUUID();await assert.rejects(pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[randomUUID(),other,account,destination,'1','foreign']),/not found/);
 delete process.env.WITHDRAWAL_ENCRYPTION_KEY;assert.equal((await call(bank)).status,503);assert.equal((await call()).body.submissionEnabled,false);
});
test('withdrawal event emails are deduplicated, owner-bound, private and approval never says paid',async()=>{
 const emails=(await pg.query('SELECT user_id,type,payload,event_key FROM email_outbox ORDER BY created_at')).rows;
 assert.equal(emails.filter(e=>e.type==='withdrawal_requested').length,3);
 assert.equal(emails.filter(e=>e.type==='withdrawal_cancelled').length,2);
 assert.equal(emails.filter(e=>e.type==='withdrawal_approved').length,1);
 assert.equal(emails.filter(e=>e.type==='withdrawal_rejected').length,1);
 assert.ok(emails.every(e=>e.user_id===user&&Object.keys(e.payload).sort().join(',')==='occurredAt,reference'));
 assert.equal(JSON.stringify(emails).includes('PRIVATE ADMIN NOTE'),false);assert.equal(JSON.stringify(emails).includes(bank.account),false);
 const {renderEmail}=await import('../server/email-templates.mjs');const approved=renderEmail('withdrawal_approved',emails.find(e=>e.type==='withdrawal_approved').payload);
 assert.match(approved.text,/Approval is not payment/);assert.match(approved.text,/funds remained held/);
});
test('reviewing email omits staff notes and a queue insertion failure rolls back a new withdrawal hold',async()=>{
 const id=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,destination,'100','mail-review-test']);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,user,'reviewing','SENSITIVE STAFF NOTE']);
 const mail=(await pg.query("SELECT payload FROM email_outbox WHERE type='withdrawal_reviewing'")).rows;assert.equal(mail.length,1);assert.equal(mail[0].payload.reference,id);assert.equal(JSON.stringify(mail).includes('SENSITIVE'),false);
 const before=(await pg.query('SELECT available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].available_units;
 await pg.exec("CREATE FUNCTION fail_withdrawal_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test queue failure'; END; $$;CREATE TRIGGER fail_withdrawal_mail BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_withdrawal_mail()");
 const failedId=randomUUID();await assert.rejects(pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[failedId,user,account,destination,'100','mail-rollback-test']),/test queue failure/);
 await pg.exec('DROP TRIGGER fail_withdrawal_mail ON email_outbox');assert.equal((await pg.query('SELECT available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].available_units,before);assert.equal((await pg.query('SELECT count(*) FROM withdrawal_requests WHERE id=$1',[failedId])).rows[0].count,0);
});

test('manual payouts: approval, Super Admin access, unique attestation, exact ledger debit and private destination emails',async()=>{
 process.env.WITHDRAWAL_ENCRYPTION_KEY='d'.repeat(64);process.env.WITHDRAWALS_ENABLED='true';process.env.SUPER_ADMIN_IDS=other;delete process.env.MANUAL_WITHDRAWAL_PAYOUTS_ENABLED;
 const {default:admin}=await import('../server/routes/admin.mjs');
 async function adminCall(data,auth=otherToken){let status=200,body;await admin({method:'POST',body:data,headers:{cookie:`__Host-invemon-session=${auth}`,origin:'https://invemon.example','content-type':'application/json','x-forwarded-for':`198.51.100.${++calls}`}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};}
 const run=(operation,id,more={},auth=otherToken)=>adminCall({action:'manual-withdrawal-payout',operation,id,currentPassword:password,...more},auth);
 async function operationCounts(){let status=200,result;await admin({method:'GET',query:{view:'operations'},headers:{cookie:`__Host-invemon-session=${otherToken}`,origin:'https://invemon.example','x-forwarded-for':`198.51.100.${++calls}`}},{setHeader(){},status(n){status=n;return this;},json(v){result=v;return this;}});assert.equal(status,200);return result.counts;}
 const initialCounts=await operationCounts();
 const wire=(await call({...bank,kind:'wire',label:'Wire destination'})).body.id;
 const req=(await request(randomUUID(),{id:wire,amount:'12.50'})).body.id;manualWireId=req;
 assert.equal((await run('prepare',req,{confirm:true})).status,503);
 process.env.MANUAL_WITHDRAWAL_PAYOUTS_ENABLED='true';
 assert.equal((await run('prepare',req,{confirm:true},token)).status,403);
 assert.equal((await run('prepare',req,{confirm:true})).status,409,'pending cannot be sent');
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),req,other,'approved','Reviewed']);
 const prepared=await run('prepare',req,{confirm:true});assert.equal(prepared.status,200);const preparedCounts=await operationCounts();assert.equal(preparedCounts.prepared_unsent,initialCounts.prepared_unsent+1);assert.equal(preparedCounts.sent_unconfirmed,initialCounts.sent_unconfirmed);assert.equal(prepared.body.destination.kind,'wire');assert.equal(prepared.body.destination.details.account,bank.account);assert.ok(prepared.body.counterparts.some(a=>a.id===custody));
 assert.equal((await pg.query('SELECT count(*)::int n FROM withdrawal_payout_accesses WHERE withdrawal_id=$1',[req])).rows[0].n,1);
 await assert.rejects(pg.query('SELECT admin_review_withdrawal($1,$2,$3,1,$4,$5)',[randomUUID(),req,other,'rejected','Late rejection']),/blocked/);
 assert.equal((await call({action:'cancel',id:req,currentPassword:password})).status,409);
 assert.equal((await run('record-sent',req,{confirm:true,transferReference:'wire-ref-001',counterpartId:randomUUID()})).status,400);
 const before=(await pg.query('SELECT total_units,reserved_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];
 await pg.exec("CREATE FUNCTION fail_payout_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type='withdrawal_sent' THEN RAISE EXCEPTION 'test mail failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fail_payout_mail BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_payout_mail()");
 assert.equal((await run('record-sent',req,{confirm:true,transferReference:'wire-ref-001',counterpartId:custody})).status,500);
 await pg.exec('DROP TRIGGER fail_payout_mail ON email_outbox');assert.deepEqual((await pg.query('SELECT total_units,reserved_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0],before);
 assert.equal((await run('record-sent',req,{confirm:true,transferReference:'wire-ref-001',counterpartId:custody})).status,200);
 const sentCounts=await operationCounts();assert.equal(sentCounts.prepared_unsent,initialCounts.prepared_unsent);assert.equal(sentCounts.sent_unconfirmed,initialCounts.sent_unconfirmed+1);
 assert.equal((await run('record-sent',req,{confirm:true,transferReference:'wire-ref-001',counterpartId:custody})).status,200,'identical retry is idempotent');
 assert.equal((await run('record-sent',req,{confirm:true,transferReference:'different-ref',counterpartId:custody})).status,409);
 assert.equal((await run('prepare',req,{confirm:true})).status,409,'a recorded payout cannot disclose the destination again');
 const after=(await pg.query('SELECT total_units,reserved_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];assert.equal(BigInt(after.total_units),BigInt(before.total_units)-1250n);assert.equal(BigInt(after.reserved_units),BigInt(before.reserved_units)-1250n);
 const mails=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='withdrawal_sent' AND payload->>'reference'=$1",[req])).rows;assert.equal(mails.length,1);assert.equal(mails[0].user_id,user);assert.equal(mails[0].payload.units,'1250');assert.equal(mails[0].payload.destinationMasked,'WIRE · …6789');assert.ok(!JSON.stringify(mails).includes(bank.account));assert.ok(!JSON.stringify(mails).includes('wire-ref-001'));
 const {renderEmail}=await import('../server/email-templates.mjs');const mail=renderEmail('withdrawal_sent',mails[0].payload);assert.match(mail.text,/12\.50 USD:BANK/);assert.match(mail.text,/WIRE · …6789/);assert.match(mail.text,/does not independently verify delivery or receipt/);
 const history=(await call()).body.requests.find(r=>r.id===req);assert.equal(history.payout_recorded,true);assert.equal(history.state,'consumed');
 const timeline=await call(undefined,token,undefined,`/api/withdrawals?view=timeline&id=${req}`);assert.equal(timeline.status,200);
 assert.deepEqual(new Set(timeline.body.events.map(e=>e.kind)),new Set(['funds_held','review_approved','payout_prepared','debit_recorded','payout_sent']));
 assert.equal(JSON.stringify(timeline.body).includes('wire-ref-001'),false);assert.equal(JSON.stringify(timeline.body).includes('Reviewed'),false);assert.equal(JSON.stringify(timeline.body).includes(bank.account),false);
 assert.equal((await call(undefined,otherToken,undefined,`/api/withdrawals?view=timeline&id=${req}`)).status,404);assert.equal((await call(undefined,'',undefined,`/api/withdrawals?view=timeline&id=${req}`)).status,401);
});

test('manual crypto payout includes masked selected wallet and exact asset without revealing wallet or secret',async()=>{
 const cryptoAccount=randomUUID(),cryptoCustody=randomUUID();
 await pg.query("INSERT INTO ledger_accounts VALUES($1,'BTC:BITCOIN','customer_liability',$2),($3,'BTC:BITCOIN','custody',NULL)",[cryptoAccount,user,cryptoCustody]);
 await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'crypto-credit','crypto-test',JSON.stringify([{accountId:cryptoAccount,asset:'BTC:BITCOIN',units:'-100000000'},{accountId:cryptoCustody,asset:'BTC:BITCOIN',units:'100000000'}])]);
 const address='bc1qtestaddressonly';const saved=await call({action:'save-destination',kind:'crypto',asset:'BTC:BITCOIN',label:'My crypto',address,memo:'123',currentPassword:password});assert.equal(saved.status,201);
 const req=(await call({action:'request',id:saved.body.id,amount:'0.12345678',requestKey:randomUUID(),currentPassword:password})).body.id;
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),req,other,'approved','Reviewed']);
 await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[req,other]);await pg.query('SELECT record_manual_withdrawal_sent($1,$2,$3,$4)',[req,other,'txid-test-001',cryptoCustody]);
 const email=(await pg.query("SELECT payload FROM email_outbox WHERE type='withdrawal_sent' AND payload->>'reference'=$1",[req])).rows[0].payload;
 const {renderEmail}=await import('../server/email-templates.mjs');const text=renderEmail('withdrawal_sent',email).text;assert.match(text,/0\.12345678 BTC:BITCOIN/);assert.match(text,/…ssonly/);assert.ok(!text.includes(address));assert.ok(!text.includes('txid-test-001'));
});

test('withdrawal notification delivery skips outdated held messages and sends only the recorded payout',async()=>{
 await pg.query("DELETE FROM email_outbox WHERE user_id=$1 AND payload->>'reference'<>$2",[user,manualWireId]);
 process.env.RESEND_API_KEY='test';process.env.EMAIL_FROM='Invemon <test@example.invalid>';const calls=[];const old=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{calls.push(JSON.parse(options.body));return new Response(JSON.stringify({id:'provider-test'}),{status:200});};
 try{
  const {dispatchNotifications}=await import('../server/notifications.mjs');const result=await dispatchNotifications({userId:user});
  assert.equal(result.accepted,1);assert.equal(result.skipped,2);assert.equal(calls.length,1);assert.deepEqual(calls[0].to,['withdraw@example.com']);assert.match(calls[0].text,/recorded as sent/);
 }finally{globalThis.fetch=old;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
});

test('a reused bank transfer reference cannot debit another withdrawal',async()=>{
 const req=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[req,user,account,destination,'100','duplicate-payout-reference']);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),req,other,'approved','Reviewed']);
 await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[req,other]);
 // The same reference is unique within each method/asset. Original was wire;
 // this request uses ACH, so create a second wire request for the collision.
 const wire=(await pg.query("SELECT id FROM withdrawal_destinations WHERE user_id=$1 AND kind='wire' ORDER BY created_at DESC LIMIT 1",[user])).rows[0].id;
 const second=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[second,user,account,wire,'100','duplicate-payout-reference-wire']);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),second,other,'approved','Reviewed']);await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[second,other]);
 await assert.rejects(pg.query('SELECT record_manual_withdrawal_sent($1,$2,$3,$4)',[second,other,'wire-ref-001',custody]),/duplicate key/);
 assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[second])).rows[0].state,'held');
 assert.equal((await pg.query('SELECT count(*)::int n FROM withdrawal_payout_records WHERE withdrawal_id=$1',[second])).rows[0].n,0);
 await assert.rejects(pg.query('SELECT record_manual_withdrawal_sent($1,$2,$3,$4)',[second,user,'new-ref-002',custody]),/prepared by this operator/);
});

async function outcome(operation,id,extra={},auth=otherToken){
 const {default:admin}=await import('../server/routes/admin.mjs');let status=200,body;
 await admin({method:'POST',body:{action:'manual-withdrawal-payout',operation,id,currentPassword:password,confirm:true,...extra},headers:{cookie:auth?`__Host-invemon-session=${auth}`:'',origin:'https://invemon.example','content-type':'application/json','x-forwarded-for':`203.0.113.${++calls}`}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};
}

test('completion requires authorized attestation but no password re-entry, and queues an owner-only confirmation',async()=>{
 delete process.env.MANUAL_WITHDRAWAL_OUTCOMES_ENABLED;
 assert.equal((await outcome('record-completed',manualWireId,{evidenceReference:'completion-001'})).status,503);
 process.env.MANUAL_WITHDRAWAL_OUTCOMES_ENABLED='true';
 assert.equal((await outcome('record-completed',manualWireId,{evidenceReference:'completion-001'},token)).status,403);
 assert.equal((await outcome('record-completed',manualWireId,{evidenceReference:'x'})).status,400);
 const result=await outcome('record-completed',manualWireId,{evidenceReference:'completion-001'});assert.equal(result.status,200);assert.equal(result.body.independentlyVerified,false);
 assert.equal((await outcome('record-completed',manualWireId,{evidenceReference:'completion-001'})).status,200);
 assert.equal((await outcome('record-completed',manualWireId,{evidenceReference:'other-001'})).status,409);
 const messages=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='withdrawal_completed' AND payload->>'reference'=$1",[manualWireId])).rows;assert.equal(messages.length,1);assert.equal(messages[0].user_id,user);assert.ok(!JSON.stringify(messages).includes('completion-001'));
 const {renderEmail}=await import('../server/email-templates.mjs');const mail=renderEmail('withdrawal_completed',messages[0].payload);assert.match(mail.text,/12\.50 USD:BANK/);assert.match(mail.text,/has not independently verified receipt/);
 assert.equal((await call()).body.requests.find(r=>r.id===manualWireId).payout_completed,true);
});

test('sent failure reports the reason but restores balance only after full returned-funds attestation',async()=>{
 const before=(await pg.query('SELECT total_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];
 const reason='Bank reported an unsuccessful transfer';
 assert.equal((await outcome('record-failed',manualWireId,{unsent:false,reason})).status,200);
 assert.deepEqual((await pg.query('SELECT total_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0],before);
 const pending=(await call()).body.requests.find(r=>r.id===manualWireId);assert.equal(pending.failure_reason,reason);assert.equal(pending.refund_recorded,false);
 const failure=(await pg.query("SELECT payload FROM email_outbox WHERE type='withdrawal_failed' AND payload->>'reference'=$1",[manualWireId])).rows[0].payload;
 const {renderEmail}=await import('../server/email-templates.mjs');const pendingEmail=renderEmail('withdrawal_failed',failure);assert.match(pendingEmail.text,/Reason: Bank reported/);assert.match(pendingEmail.text,/has not yet been restored/);
 assert.equal((await outcome('record-refund',manualWireId,{evidenceReference:'r'})).status,400);
 await pg.exec("CREATE FUNCTION fail_refund_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type='withdrawal_refunded' THEN RAISE EXCEPTION 'refund email failed'; END IF; RETURN NEW; END; $$;CREATE TRIGGER fail_refund_mail BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_refund_mail()");
 assert.equal((await outcome('record-refund',manualWireId,{evidenceReference:'return-wire-001'})).status,500);
 await pg.exec('DROP TRIGGER fail_refund_mail ON email_outbox');assert.deepEqual((await pg.query('SELECT total_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0],before);
 assert.equal((await pg.query('SELECT count(*)::int n FROM withdrawal_payout_refunds WHERE withdrawal_id=$1',[manualWireId])).rows[0].n,0);
 assert.equal((await outcome('record-refund',manualWireId,{evidenceReference:'return-wire-001'})).status,200);
 assert.equal((await outcome('record-refund',manualWireId,{evidenceReference:'return-wire-001'})).status,200);
 assert.equal((await outcome('record-refund',manualWireId,{evidenceReference:'different-return'})).status,409);
 const after=(await pg.query('SELECT total_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];assert.equal(BigInt(after.total_units)-BigInt(before.total_units),1250n);assert.equal(BigInt(after.available_units)-BigInt(before.available_units),1250n);
 const refund=(await pg.query('SELECT * FROM withdrawal_payout_refunds WHERE withdrawal_id=$1',[manualWireId])).rows[0];const original=(await pg.query('SELECT journal_id FROM withdrawal_payout_records WHERE withdrawal_id=$1',[manualWireId])).rows[0].journal_id;
 assert.equal((await pg.query('SELECT reverses FROM ledger_journals WHERE id=$1',[refund.reversal_journal_id])).rows[0].reverses,original);
 const customer=(await call()).body.requests.find(r=>r.id===manualWireId);assert.equal(customer.refund_recorded,true);assert.equal(customer.failure_reason,reason);assert.ok(!JSON.stringify(customer).includes('return-wire-001'));
 const events=await call(undefined,token,undefined,`/api/withdrawals?view=timeline&id=${manualWireId}`);assert.ok(events.body.events.some(e=>e.kind==='payout_failed'));assert.ok(events.body.events.some(e=>e.kind==='payout_returned'));assert.equal(JSON.stringify(events.body).includes(reason),false);assert.equal(JSON.stringify(events.body).includes('return-wire-001'),false);
 const refundMail=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='withdrawal_refunded' AND payload->>'reference'=$1",[manualWireId])).rows;assert.equal(refundMail.length,1);assert.equal(refundMail[0].user_id,user);
 const rendered=renderEmail('withdrawal_refunded',refundMail[0].payload);assert.match(rendered.text,/Reason: Bank reported/);assert.match(rendered.text,/restored to your available/);assert.ok(!rendered.text.includes('return-wire-001'));
});

test('confirmed unsent failure releases the hold once and forbids recording it sent',async()=>{
 const id=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,destination,'200','unsent-failure-test']);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,other,'approved','Reviewed']);await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[id,other]);
 const before=(await pg.query('SELECT total_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];
 assert.equal((await outcome('record-failed',id,{unsent:true,reason:'Destination rejected',evidenceReference:'unsent-evidence',confirm:false})).status,400);
 assert.equal((await outcome('record-failed',id,{unsent:true,reason:'Destination rejected',evidenceReference:'unsent-evidence'})).status,200);
 assert.equal((await outcome('record-failed',id,{unsent:true,reason:'Destination rejected',evidenceReference:'unsent-evidence'})).status,200);
 const after=(await pg.query('SELECT total_units,available_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];assert.equal(after.total_units,before.total_units);assert.equal(BigInt(after.available_units)-BigInt(before.available_units),200n);
 assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[id])).rows[0].state,'released');
 const refund=(await pg.query('SELECT * FROM withdrawal_payout_refunds WHERE withdrawal_id=$1',[id])).rows[0];assert.equal(refund.reversal_journal_id,null);
 await assert.rejects(pg.query('SELECT record_manual_withdrawal_sent($1,$2,$3,$4)',[id,other,'late-ref-002',custody]),/held/);
 await assert.rejects(pg.query('SELECT prepare_manual_withdrawal($1,$2)',[id,other]),/already assigned/);
 const entries=(await pg.query("SELECT type FROM email_outbox WHERE payload->>'reference'=$1 AND type IN ('withdrawal_failed','withdrawal_refunded')",[id])).rows;assert.deepEqual(entries.map(e=>e.type),['withdrawal_refunded']);
});

test('crypto return reverses exact atomic units and outcome emails escape customer-visible reasons',async()=>{
 const payout=(await pg.query("SELECT p.withdrawal_id,r.account_id FROM withdrawal_payout_records p JOIN fund_reservations r ON r.id=p.withdrawal_id WHERE p.transfer_reference='txid-test-001'")).rows[0];
 const before=(await pg.query('SELECT total_units FROM ledger_spendable_balances WHERE id=$1',[payout.account_id])).rows[0].total_units;
 const reason='Address rejected <script>alert(1)</script>';
 assert.equal((await outcome('record-failed',payout.withdrawal_id,{unsent:false,reason})).status,200);
 assert.equal((await outcome('record-refund',payout.withdrawal_id,{evidenceReference:'return-crypto-001'})).status,200);
 const after=(await pg.query('SELECT total_units FROM ledger_spendable_balances WHERE id=$1',[payout.account_id])).rows[0].total_units;assert.equal(BigInt(after)-BigInt(before),12345678n);
 const payload=(await pg.query("SELECT payload FROM email_outbox WHERE type='withdrawal_refunded' AND payload->>'reference'=$1",[payout.withdrawal_id])).rows[0].payload;
 const {renderEmail}=await import('../server/email-templates.mjs');const email=renderEmail('withdrawal_refunded',payload);assert.match(email.text,/0\.12345678 BTC:BITCOIN/);assert.ok(!email.html.includes('<script>'));assert.ok(email.html.includes('&lt;script&gt;'));
});

test('outcome dispatch skips superseded completion and failure messages',async()=>{
 await pg.query("DELETE FROM email_outbox WHERE user_id=$1 AND payload->>'reference'<>$2",[user,manualWireId]);
 process.env.RESEND_API_KEY='test';process.env.EMAIL_FROM='Invemon <test@example.invalid>';const messages=[];const old=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{messages.push(JSON.parse(options.body));return new Response(JSON.stringify({id:'provider-test'}),{status:200});};
 try{const {dispatchNotifications}=await import('../server/notifications.mjs');const result=await dispatchNotifications({userId:user});assert.equal(result.accepted,1);assert.equal(result.skipped,2);assert.equal(messages.length,1);assert.match(messages[0].text,/amount has been restored/i);}
 finally{globalThis.fetch=old;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
});

test('unsent status can only be attested by the assigned operator and queue failure is atomic',async()=>{
 const id=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,destination,'100','unsent-safety-test']);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,other,'approved','Reviewed']);await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[id,other]);
 await assert.rejects(pg.query('SELECT record_withdrawal_failure($1,$2,$3,$4,$5)',[id,user,'Unable to send',true,'proof-002']),/assigned operator/);
 const before=(await pg.query('SELECT total_units,reserved_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];
 await pg.exec("CREATE FUNCTION fail_unsent_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type='withdrawal_refunded' THEN RAISE EXCEPTION 'test unsent queue error'; END IF; RETURN NEW; END; $$;CREATE TRIGGER fail_unsent_mail BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_unsent_mail()");
 await assert.rejects(pg.query('SELECT record_withdrawal_failure($1,$2,$3,$4,$5)',[id,other,'Unable to send',true,'proof-002']),/test unsent queue error/);
 await pg.exec('DROP TRIGGER fail_unsent_mail ON email_outbox');
 assert.deepEqual((await pg.query('SELECT total_units,reserved_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0],before);
 assert.equal((await pg.query('SELECT count(*)::int n FROM withdrawal_payout_failures WHERE withdrawal_id=$1',[id])).rows[0].n,0);
 assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[id])).rows[0].state,'held');
});

test('refund requires reported failure and return evidence cannot be reused for a second wire',async()=>{
 const wire=(await pg.query("SELECT id FROM withdrawal_destinations WHERE user_id=$1 AND kind='wire' ORDER BY created_at DESC LIMIT 1",[user])).rows[0].id;
 const id=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,wire,'250','refund-duplicate-evidence-test']);
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,other,'approved','Reviewed']);await pg.query('SELECT prepare_manual_withdrawal($1,$2)',[id,other]);
 await pg.query('SELECT record_manual_withdrawal_sent($1,$2,$3,$4)',[id,other,'wire-ref-other-002',custody]);
 assert.equal((await outcome('record-refund',id,{evidenceReference:'return-wire-001'})).status,409,'failure must be recorded first');
 assert.equal((await outcome('record-failed',id,{unsent:false,reason:'Transfer was returned'})).status,200);
 const before=(await pg.query('SELECT total_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].total_units;
 assert.equal((await outcome('record-refund',id,{evidenceReference:'return-wire-001'})).status,409);
 assert.equal((await pg.query('SELECT total_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].total_units,before);
 assert.equal((await pg.query('SELECT count(*)::int n FROM withdrawal_payout_refunds WHERE withdrawal_id=$1',[id])).rows[0].n,0);
});

test('withdrawal history cursors are validated and scoped to their owner',async()=>{
 assert.equal((await call(undefined,token,undefined,'/api/withdrawals?before=bad')).status,400);
 const page=(await call()).body;assert.ok(page.requests.length);
 assert.deepEqual((await call(undefined,otherToken,undefined,'/api/withdrawals?before='+page.requests[0].id)).body.requests,[]);
 const older=(await call(undefined,token,undefined,'/api/withdrawals?before='+page.requests[0].id)).body.requests;
 assert.ok(older.every(r=>r.id!==page.requests[0].id));
});
test('withdrawal history paginates more than 100 same-timestamp records without duplicates',async()=>{
 const ids=[];
 await pg.transaction(async tx=>{for(let i=0;i<105;i++){const id=randomUUID();ids.push(id);await tx.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,destination,'1',randomUUID()]);await tx.query('SELECT cancel_customer_withdrawal($1,$2)',[id,user]);}});
 const first=(await call()).body;assert.equal(first.requests.length,100);assert.ok(first.nextCursor);
 const second=(await call(undefined,token,undefined,'/api/withdrawals?before='+first.nextCursor)).body;
 const all=[...first.requests,...second.requests];assert.equal(new Set(all.map(r=>r.id)).size,all.length);assert.ok(ids.every(id=>all.some(r=>r.id===id)));
});

test('USD deposit and bonus balances support ACH and wire requests with Super Admin approval before payout',async()=>{
 process.env.WITHDRAWAL_ENCRYPTION_KEY='d'.repeat(64);process.env.WITHDRAWALS_ENABLED='true';process.env.MANUAL_WITHDRAWAL_PAYOUTS_ENABLED='true';process.env.SUPER_ADMIN_IDS=other;process.env.FUNDING_ADMIN_IDS=user;
 const usdAccount=randomUUID(),usdCustody=randomUUID();
 await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD','customer_liability',$2),($3,'USD','custody',NULL)",[usdAccount,user,usdCustody]);
 await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'usd-bank-credit','usd-bank-credit-evidence',JSON.stringify([{accountId:usdAccount,asset:'USD',units:'-5000'},{accountId:usdCustody,asset:'USD',units:'5000'}])]);
 const {default:admin}=await import('../server/routes/admin.mjs');
 async function adminCall(data,auth){let status=200,body;await admin({method:'POST',body:data,headers:{cookie:`__Host-invemon-session=${auth}`,origin:'https://invemon.example','content-type':'application/json','x-forwarded-for':`203.0.113.${++calls}`}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};}
 for(const kind of ['ach','wire']){
  const saved=await call({...bank,asset:'USD',kind});assert.equal(saved.status,201);
  const result=await request(randomUUID(),{id:saved.body.id,amount:'10.00'});assert.equal(result.status,201);assert.equal(result.body.payoutInitiated,false);
  const id=result.body.id,review={action:'review',id,revision:0,decision:'approved',note:'Reviewed',currentPassword:password};
  const prepare={action:'manual-withdrawal-payout',operation:'prepare',id,confirm:true,currentPassword:password};
  assert.equal((await adminCall(review,token)).status,403,'limited admins cannot approve');
  assert.equal((await adminCall(prepare,otherToken)).status,409,'pending requests cannot be prepared');
  assert.equal((await adminCall(review,otherToken)).status,200);
  const held=(await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[id])).rows[0];assert.equal(held.state,'held','approval does not pay or debit');
  const prepared=await adminCall(prepare,otherToken);assert.equal(prepared.status,200);assert.equal(prepared.body.destination.kind,kind);
  assert.equal((await adminCall({action:'manual-withdrawal-payout',operation:'record-sent',id,confirm:true,currentPassword:password,transferReference:`usd-${kind}-external-test`,counterpartId:usdCustody},otherToken)).status,200);
 }
 assert.equal((await pg.query('SELECT available_units FROM ledger_spendable_balances WHERE id=$1',[usdAccount])).rows[0].available_units,'3000');
});

test('full withdrawal destination access uses authenticated permissions, is scoped and audited, and does not approve payments',async()=>{
 process.env.WITHDRAWAL_ENCRYPTION_KEY='d'.repeat(64);process.env.SUPER_ADMIN_IDS=other;delete process.env.FUNDING_ADMIN_IDS;
 const staff=randomUUID(),staffToken='c'.repeat(64);
 await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,'withdrawal-staff@example.invalid',$2,now(),'test')",[staff,await hashPassword(password)]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(staffToken).digest('hex'),staff]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"withdrawals\"]',1,$2)",[staff,other]);
 const {default:admin}=await import('../server/routes/admin.mjs');
 async function reveal(id,auth=staffToken,pw=password){let status=200,body;await admin({method:'POST',body:{action:'reveal-withdrawal-destination',id,currentPassword:pw},headers:{cookie:`__Host-invemon-session=${auth}`,origin:'https://invemon.example','content-type':'application/json','x-forwarded-for':`198.18.0.${++calls}`}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return {status,body};}
 const bankRequest=(await pg.query("SELECT w.id FROM withdrawal_requests w JOIN withdrawal_destinations d ON d.id=w.destination_id WHERE w.user_id=$1 AND d.kind='wire' LIMIT 1",[user])).rows[0].id;
 const cryptoRequest=(await pg.query("SELECT w.id FROM withdrawal_requests w JOIN withdrawal_destinations d ON d.id=w.destination_id WHERE w.user_id=$1 AND d.kind='crypto' LIMIT 1",[user])).rows[0].id;
 assert.equal((await reveal(bankRequest,token)).status,403,'ordinary user cannot reveal');
 assert.equal((await reveal(bankRequest)).status,404,'unassigned customer is not visible');
 await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET owner_id=excluded.owner_id',[user,staff]);
 await pg.query("UPDATE staff_access SET permissions='[]' WHERE user_id=$1",[staff]);assert.equal((await reveal(bankRequest)).status,403,'withdrawal permission is required');
 await pg.query("UPDATE staff_access SET permissions='[\"withdrawals\"]' WHERE user_id=$1",[staff]);
 const before=(await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[bankRequest])).rows[0].state;
 let result=await reveal(bankRequest);assert.equal(result.status,200);assert.equal(result.body.destination.details.account,bank.account);
 result=await reveal(cryptoRequest,otherToken);assert.equal(result.status,200);assert.equal(result.body.destination.details.address,'bc1qtestaddressonly');
 assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[bankRequest])).rows[0].state,before);
 const audit=(await pg.query('SELECT * FROM withdrawal_destination_review_accesses ORDER BY created_at')).rows;
 assert.equal(audit.length,2);assert.equal(audit[0].actor_id,staff);assert.equal(audit[0].withdrawal_id,bankRequest);assert.equal(audit[1].actor_id,other);assert.equal(JSON.stringify(audit).includes(bank.account),false);
 await assert.rejects(pg.exec('DELETE FROM withdrawal_destination_review_accesses'),/immutable/);
 await pg.exec("CREATE FUNCTION fail_review_disclosure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit failure'; END; $$; CREATE TRIGGER fail_review_disclosure BEFORE INSERT ON withdrawal_destination_review_accesses FOR EACH ROW EXECUTE FUNCTION fail_review_disclosure()");
 result=await reveal(bankRequest);assert.equal(result.status,500);assert.equal(JSON.stringify(result.body).includes(bank.account),false);
 await pg.exec('DROP TRIGGER fail_review_disclosure ON withdrawal_destination_review_accesses');
});


test('withdrawal timeline pages tied and microsecond events, scopes cursors, and returns metadata only',async()=>{
 const id=randomUUID();await pg.query('SELECT request_customer_withdrawal($1,$2,$3,$4,$5,$6)',[id,user,account,destination,'1','timeline-test']);
 await pg.transaction(async tx=>{for(let i=1;i<=105;i++)await tx.query("INSERT INTO admin_review_events(id,reservation_id,revision,actor_id,decision,note,created_at) VALUES($1,$2,$3,$4,'reviewing','PRIVATE REVIEW NOTE', TIMESTAMPTZ '2026-01-01 00:00:00+00' + (($3 % 3) * interval '1 microsecond'))",[randomUUID(),id,i,other]);});
 const base=`/api/withdrawals?view=timeline&id=${id}`;let cursor=null,events=[],pages=0;
 do{const result=await call(undefined,token,undefined,base+(cursor?'&before='+encodeURIComponent(cursor):''));assert.equal(result.status,200);assert.ok(result.body.events.length<=50);events.push(...result.body.events);cursor=result.body.nextCursor;pages++;assert.ok(pages<=4);}while(cursor);
 assert.equal(events.filter(e=>e.kind==='review_reviewing').length,105);assert.equal(events.filter(e=>e.kind==='funds_held').length,1);for(const micros of ['000000','000001','000002'])assert.equal(events.filter(e=>e.kind==='review_reviewing'&&e.occurred_at===`2026-01-01T00:00:00.${micros}Z`).length,35);assert.equal(pages,3);assert.equal(JSON.stringify(events).includes('PRIVATE REVIEW NOTE'),false);assert.ok(events.every(e=>Object.keys(e).sort().join(',')==='kind,occurred_at'));
 const first=await call(undefined,token,undefined,base);const cursorValue=first.body.nextCursor;assert.ok(cursorValue);
 assert.equal((await call(undefined,token,undefined,base+'&before=invalid')).status,400);
 assert.equal((await call(undefined,token,undefined,`/api/withdrawals?view=timeline&id=${requestId}&before=${encodeURIComponent(cursorValue)}`)).status,400);
 assert.equal((await call(undefined,token,undefined,'/api/withdrawals?view=timeline&id=bad')).status,400);
 assert.equal((await call(undefined,token,undefined,`/api/withdrawals?view=timeline&id=${randomUUID()}`)).status,404);
 assert.equal((await call(undefined,otherToken,undefined,base)).status,404);
 await pg.query('SELECT cancel_customer_withdrawal($1,$2)',[id,user]);
});

test('iUSD-DEMO: isolated grant, encrypted request, operator check, verified debit and owner history',async t=>{
 const {manualPayout}=await import('../server/admin-withdrawal-payouts.mjs');
 const {Interface}=await import('ethers');
 const asset='IUSD-DEMO:BSC-TESTNET',address='0x'+'12'.repeat(20),contract='0x'+'23'.repeat(20),operator='0x'+'34'.repeat(20);
 const dest={action:'save-destination',kind:'crypto',asset,address,label:'Practice'};
 delete process.env.IUSD_DEMO_ENABLED;
 assert.throws(()=>validateDestination(dest),/not configured/);
 Object.assign(process.env,{IUSD_DEMO_ENABLED:'true',IUSD_DEMO_CONTRACT:contract,IUSD_DEMO_OPERATOR:operator,
  WITHDRAWALS_ENABLED:'true',MANUAL_WITHDRAWAL_PAYOUTS_ENABLED:'true',SUPER_ADMIN_IDS:other});
 for(const bad of [{address:operator},{address:'0x'+'0'.repeat(40)},{address:'short'},{memo:'memo'}])
  assert.throws(()=>validateDestination({...dest,...bad}));
 await sql`SELECT set_config('invemon.demo_user',${user},false)`;
 const seed=fs.readFileSync(new URL('../contracts/seed-demo.sql',import.meta.url),'utf8');
 await pg.exec(seed);await pg.exec(seed);
 const balance=async()=>(await call()).body.accounts.find(a=>a.asset===asset).available_units;
 assert.equal(String(await balance()),'100000000');
 const saved=await call(dest);assert.equal(saved.status,201);
 const result=await call({action:'request',id:saved.body.id,amount:'1.25',requestKey:randomUUID()});
 assert.equal(result.status,201);
 const id=result.body.id;
 await pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,other,'approved','Testnet only']);
 const actor={id:other,mfa_secret:'test',mfa_verified:true,email_verified_at:new Date()};
 const prepared=await manualPayout(sql,actor,{operation:'prepare',confirm:true,id});
 const {requestId,units}=prepared.demo;
 assert.equal(units,'1250000');assert.equal(prepared.demo.recipient,address);
 const hash='0x'+'ab'.repeat(32),action={operation:'record-sent',id,confirm:true,transferReference:hash,counterpartId:prepared.counterparts[0].id};
 const abi=new Interface(['event Transfer(address indexed from,address indexed to,uint256 units)','event DemoPayout(bytes16 indexed id,address indexed recipient,uint256 units)']);
 const log=(name,args)=>({address:contract,...abi.encodeEventLog(name,args)});
 const receipt={from:operator,to:contract,status:'0x1',transactionHash:hash,blockNumber:'0x1',blockHash:'0x'+'55'.repeat(32),
  logs:[log('Transfer',[operator,address,units]),log('DemoPayout',[requestId,address,units])]};
 const replies={eth_chainId:'0x38',eth_blockNumber:'0xc',eth_getTransactionReceipt:receipt,eth_getBlockByNumber:{hash:receipt.blockHash}};
 t.mock.method(globalThis,'fetch',async(_,opts)=>Response.json({id:1,result:replies[JSON.parse(opts.body).method]}));
 await assert.rejects(manualPayout(sql,actor,action),/not verified/);
 assert.equal((await sql`SELECT * FROM withdrawal_payout_records WHERE withdrawal_id=${id}`).length,0);
 replies.eth_chainId='0x61';
 assert.equal((await manualPayout(sql,actor,action)).receiptVerified,true);
 assert.equal(String(await balance()),'98750000');
 assert.equal((await call()).body.requests.find(r=>r.id===id).demo_hash,hash);
 assert.equal(JSON.stringify((await call(undefined,otherToken)).body).includes(hash),false);
});
