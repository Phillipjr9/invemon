import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[];
 page.on('pageerror',e=>errors.push(e.message));
 const customer='22222222-2222-4222-8222-222222222222';let role='super_admin',conflict=true,adjusted=false;
 const balance={asset:'USD:BANK',total_units:'10000',reserved_units:'2500',available_units:'7500',decimals:2};
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'11111111-1111-4111-8111-111111111111',name:'Operations test',email:'staff@example.invalid',adminRole:'super_admin',emailVerified:true,mfaEnabled:true}}}));
 await page.route('**/api/admin**',r=>{
  const view=new URL(r.request().url()).searchParams.get('view');
  if(r.request().method()==='POST'){
   const input=r.request().postDataJSON();writes.push(input);assert.equal(input.action,'balance-adjustment');assert.equal(input.customerId,customer);
   if(conflict)return r.fulfill({status:409,json:{error:'Balance changed; reconcile before retrying.'}});
   adjusted=true;return r.fulfill({json:{journalId:'journal-test',providerPaymentChanged:false}});
  }
  if(view==='analytics')return r.fulfill({json:{rows:[],days:30,timezone:'UTC',asOf:new Date().toISOString()}});
  if(view==='inventory')return r.fulfill({json:{assets:[],inventories:[],pairs:[],events:[]}});
  if(view==='orders')return r.fulfill({json:{orders:[]}});
  if(view==='deposits')return r.fulfill({json:{deposits:[]}});
  if(view==='customers')return r.fulfill({json:{customers:[{id:customer,email:'customer@example.invalid'}]}});
  if(view==='account')return r.fulfill({json:{customer:{id:customer,email:'customer@example.invalid'},balances:[balance]}});
  if(view==='communications')return r.fulfill({json:{threads:[],notices:[],thread:null,messages:[],nextCursor:null}});
  if(view==='customer-management')return r.fulfill({json:{customer:{id:customer,email:'customer@example.invalid',profile:{name:'Customer'},access_status:'active',owner_id:null,owner_revision:0},portfolios:[],owners:[],events:[],sessionCount:0,superAdmin:true}});
  if(view==='customer-workspace')return r.fulfill({json:{customer:{id:customer,email:'customer@example.invalid'},balances:[balance],assets:[{code:'USD:BANK',decimals:2}],payments:[{id:'deposit-request',amount_usd:'100.00',status:'waiting',provider_id:'invoice-123',provider_payment_id:'payment-456',provider_status:'confirming',reconciliation_status:'not_final',credited_journal_id:null,created_at:'2026-11-27T10:00:00Z'}],withdrawals:[],trades:[],adjustments:adjusted?[{id:writes.at(-1).id,actor_id:'staff-test',asset:'USD:BANK',delta_units:'500',before_units:'10000',after_units:'10500',reason:'Reviewed accounting correction',evidence_ref:'evidence-test',journal_id:'journal-test',created_at:'2026-11-27T11:00:00Z'}]:[],adjustmentsEnabled:true,limit:100}});
  return r.fulfill({json:{requests:[],role,permissions:['customers']}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#admin`);
 await page.getByRole('navigation',{name:'Administration',exact:true}).getByRole('button',{name:'Customers',exact:true}).click();
 await page.getByLabel('Find customer',{exact:true}).fill('customer@');await page.getByRole('button',{name:'Search customers',exact:true}).click();await page.getByRole('button',{name:'customer@example.invalid',exact:true}).click();
 const workspace=page.getByRole('region',{name:'Customer operations',exact:true});await workspace.getByRole('heading',{name:'NOWPayments deposit history'}).waitFor();
 await workspace.getByRole('cell',{name:/Confirming/}).waitFor();await workspace.getByText('Not final',{exact:true}).waitFor();assert.equal(await workspace.getByText('not_final',{exact:true}).count(),0);await workspace.getByText('No posted credit linked',{exact:false}).waitFor();
 await workspace.getByText('Adjust real balance',{exact:true}).click();
 const form=workspace.getByRole('form',{name:'Real balance adjustment',exact:true});
 await form.getByLabel('Adjustment asset / network',{exact:true}).selectOption('USD:BANK');await form.getByLabel('Adjustment amount',{exact:true}).fill('5.00');
 await form.getByLabel('Reason for correction',{exact:true}).fill('Reviewed accounting correction');await form.getByLabel('Unique evidence reference',{exact:true}).fill('evidence-test');
 await form.getByRole('checkbox').check();await form.getByLabel('Confirm Super Admin password',{exact:true}).fill('test-password');page.on('dialog',d=>d.accept());
 await form.getByRole('button',{name:'Record real adjustment',exact:true}).click();await workspace.getByRole('alert').waitFor();
 assert.equal(await form.getByLabel('Confirm Super Admin password',{exact:true}).inputValue(),'');assert.equal(await form.getByLabel('Adjustment amount',{exact:true}).isDisabled(),true);
 conflict=false;await form.getByLabel('Confirm Super Admin password',{exact:true}).fill('test-password');await form.getByRole('button',{name:'Retry same adjustment',exact:true}).click();
 await workspace.getByText(/Adjustment recorded. Journal: journal-test/).waitFor();assert.equal(writes.length,2);assert.equal(writes[0].id,writes[1].id);assert.equal(writes[1].expectedUnits,'10000');
 await workspace.getByRole('cell',{name:/Confirming/}).waitFor();await workspace.getByText('Not final',{exact:true}).waitFor();assert.equal(await workspace.getByText('not_final',{exact:true}).count(),0);assert.equal(await form.getByLabel('Confirm Super Admin password',{exact:true}).inputValue(),'');
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){
  await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px customer workspace overflow`);
 }
 await page.screenshot({path:'.playwright/admin-customer-operations.png',fullPage:true});
 role='admin';await page.getByRole('button',{name:'Recheck Admin access',exact:true}).click();await page.getByRole('button',{name:'Search customers',exact:true}).click();await page.getByRole('button',{name:'customer@example.invalid',exact:true}).click();
 await workspace.getByRole('heading',{name:'NOWPayments deposit history',exact:true}).waitFor();assert.equal(await workspace.getByText('Adjust real balance',{exact:true}).count(),1);
 assert.deepEqual(errors,[]);console.log('PASS: customer operations, provider status distinct from credit, Super Admin adjustment controls, conflict preserves stable retry, password clearing and 320–1440px themes. HTTP mocked.');
}finally{await browser.close();}
