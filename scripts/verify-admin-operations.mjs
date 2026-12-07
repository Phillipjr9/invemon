import {selectAdminTool} from './admin-navigation-helpers.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[],auditQueries=[],ledgerQueries=[];let role='super_admin',failAudit=true;
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const id='22222222-2222-4222-8222-222222222222',later='11111111-1111-4111-8111-111111111111',now=new Date().toISOString();
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:id,name:'Operations test',email:'ops@example.invalid',emailVerified:true,mfaEnabled:true,adminRole:role}}}));
 await page.route('**/api/admin**',async r=>{
  if(r.request().method()==='POST'){const input=r.request().postDataJSON();writes.push(input);assert.equal(input.action,'dispatch-due-emails');return r.fulfill({json:{accepted:1,failed:0,notice:'Attempted due messages.'}});}
  const query=new URL(r.request().url()).searchParams,view=query.get('view');
  if(view==='operations')return r.fulfill({json:{asOf:now,counts:{customers:42,pending_email:2,failed_email:1,sent_unconfirmed:3,prepared_over_24h:2,negative_available_accounts:1},schema:{missingTables:[],missingColumns:[],missingFunctions:[],missingTriggers:[]},configuration:{email:true,balanceAdjustments:false},supportAccess:false}});
  if(view==='deliveries')return r.fulfill({json:{messages:[{id,user_id:id,email:'customer@example.invalid',type:'admin_balance_adjusted',status:query.get('status')||'pending',attempts:1,last_error:null,created_at:now,accepted_at:null,next_attempt_at:now}]}});
  if(view==='audit'){auditQueries.push(Object.fromEntries(query));if(failAudit)return r.fulfill({status:503,json:{error:'Audit temporarily unavailable'}});return r.fulfill({json:{events:[{id:query.get('before')?later:id,created_at:now,source:'security',action:query.get('before')?'older audit item':'<script>never execute</script>',actor_id:id,subject_id:null}],nextCursor:query.get('before')?null:'browser-cursor'}});}
  if(view==='ledger'){ledgerQueries.push(Object.fromEntries(query));return r.fulfill({json:{journals:[{id:query.get('before')?later:id,created_at:now,reverses:null,entries:[{line:0,accountId:id,kind:'customer_liability',userId:id,email:'customer@example.invalid',asset:'USD:BANK',units:'-900719925474099312345',decimals:2},{line:1,accountId:later,kind:'custody',userId:null,email:null,asset:'USD:BANK',units:'900719925474099312345',decimals:2}]}],nextCursor:query.get('before')?null:id,limit:30}});}
  if(view==='directory')return r.fulfill({json:{customers:[{id:query.get('before')?later:id,email:query.get('before')?'second@example.invalid':'first@example.invalid',created_at:now,email_verified_at:null}],nextCursor:query.get('before')?null:id}});
  if(view==='inventory')return r.fulfill({json:{assets:[],inventories:[],pairs:[],events:[]}});
  if(view==='orders')return r.fulfill({json:{orders:[]}});
  if(view==='analytics')return r.fulfill({json:{rows:[],days:30,timezone:'UTC',asOf:now}});
  return r.fulfill({json:{requests:[],role,permissions:role==='super_admin'?['customers','deposits','withdrawals','orders','analytics']:['customers']}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#admin`);
 const nav=page.getByRole('navigation',{name:'Administration',exact:true});
 await selectAdminTool(page,'System operations');
 const system=page.getByRole('region',{name:'System operations',exact:true});await system.getByText('42',{exact:true}).waitFor();await system.getByText(/does not have support-desk permission/).waitFor();
 await system.getByText('Recorded sends with no completion or failure attestation',{exact:true}).waitFor();await system.getByText('Prepared payouts unresolved for over 24 hours',{exact:true}).waitFor();await system.getByText('Accounts with negative available ledger balance',{exact:true}).waitFor();await system.getByText(/A zero count does not verify transfers or reserves/).waitFor();
 await system.getByText(/authorized Super Admins can record manual payout outcomes/).waitFor();await system.getByText(/not independent payment or return verification/).waitFor();
 await selectAdminTool(page,'Email delivery');
 const email=page.getByRole('region',{name:'Email delivery monitor',exact:true});await email.getByText('customer@example.invalid · Pending',{exact:true}).waitFor();
 await email.getByLabel('Delivery status',{exact:true}).selectOption('failed');await email.getByText('customer@example.invalid · Failed',{exact:true}).waitFor();
 await email.getByRole('checkbox').check();await email.getByLabel('Confirm email batch password',{exact:true}).fill('test password');await email.getByRole('button',{name:'Process up to 3 due emails',exact:true}).click();
 await email.getByText(/Provider accepted: 1;/).waitFor();assert.equal(writes.length,1);assert.equal(writes[0].acknowledged,true);assert.equal(writes[0].currentPassword,'test password');assert.equal(await email.getByLabel('Confirm email batch password',{exact:true}).inputValue(),'');
 await selectAdminTool(page,'Audit log');const audit=page.getByRole('region',{name:'Consolidated audit log',exact:true});await audit.getByRole('alert').waitFor();failAudit=false;await audit.getByRole('button',{name:'Refresh audit log',exact:true}).click();await audit.getByText('security · <script>never execute</script>',{exact:true}).waitFor();
 const auditForm=audit.getByRole('form',{name:'Filter audit events',exact:true});await auditForm.getByLabel('Audit source',{exact:true}).selectOption('security');await auditForm.getByLabel('Audit action search',{exact:true}).fill('execute');await auditForm.getByLabel('Audit actor account ID',{exact:true}).fill(id);await auditForm.getByLabel('Audit from UTC date',{exact:true}).fill('2026-01-01');await auditForm.getByRole('button',{name:'Apply audit filters',exact:true}).click();await audit.getByText('security · <script>never execute</script>',{exact:true}).waitFor();
 await audit.getByRole('button',{name:'Load older audit events',exact:true}).click();await audit.getByText('security · older audit item',{exact:true}).waitFor();assert.equal(auditQueries.at(-1).source,'security');assert.equal(auditQueries.at(-1).search,'execute');assert.equal(auditQueries.at(-1).actor,id);assert.equal(auditQueries.at(-1).from,'2026-01-01');
 const download=page.waitForEvent('download');await audit.getByRole('button',{name:'Export loaded audit events',exact:true}).click();assert.equal((await download).suggestedFilename(),'invemon-loaded-audit-events.json');
 await selectAdminTool(page,'Ledger journals');const ledger=page.getByRole('region',{name:'Ledger journals',exact:true});await ledger.getByLabel('Search ledger').fill('USD:BANK');await ledger.getByRole('button',{name:'Search ledger'}).click();await ledger.getByText('-9,007,199,254,740,993,123.45',{exact:true}).waitFor();assert.equal(ledgerQueries.at(-1).search,'USD:BANK');await ledger.getByRole('button',{name:'Load older journals'}).click();await ledger.getByText(`Journal ${later}`,{exact:true}).waitFor();assert.equal(ledgerQueries.at(-1).before,id);assert.equal(ledgerQueries.at(-1).search,'USD:BANK');const ledgerDownload=page.waitForEvent('download');await ledger.getByRole('button',{name:'Export loaded ledger records'}).click();assert.equal((await ledgerDownload).suggestedFilename(),'invemon-loaded-ledger-journals.json');
 for(const section of ['System operations','Email delivery','Audit log','Ledger journals']){
  await selectAdminTool(page,section);
  for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${section} ${theme} ${width}px overflow`);}
 }
 await selectAdminTool(page,'Customers');await page.getByRole('button',{name:'Browse registered accounts',exact:true}).click();await page.getByRole('button',{name:'first@example.invalid',exact:true}).waitFor();await page.getByRole('button',{name:'Load more accounts',exact:true}).click();await page.getByRole('button',{name:'second@example.invalid',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Load more accounts',exact:true}).count(),0);
 role='admin';await page.reload();await nav.getByRole('button',{name:'Customers',exact:true,includeHidden:true}).waitFor({state:'attached'});for(const section of ['System operations','Email delivery','Audit log','Ledger journals'])assert.equal(await nav.getByRole('button',{name:section,exact:true,includeHidden:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'Browse registered accounts',exact:true}).count(),0);assert.deepEqual(errors,[]);
 console.log('PASS: Super Admin system status, delivery filtering/bounded send/password clearing, audit error/retry/plain text, paginated account browser, restricted navigation and 320–1440px light/dark. HTTP mocked.');
}finally{await browser.close();}
