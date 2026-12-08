import {selectAdminTool} from './admin-navigation-helpers.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),requests=[],errors=[],writes=[];
 page.on('pageerror',e=>errors.push(e.message));
 const id='11111111-1111-4111-8111-111111111111',older='22222222-2222-4222-8222-222222222222',date='2026-11-27T10:00:00Z';
 await page.route('**/api/**',r=>r.fulfill({json:{}}));
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:id,email:'admin@example.invalid',name:'Admin',adminRole:'super_admin',emailVerified:true,mfaEnabled:true}}}));
 await page.route('**/api/admin**',r=>{
  if(r.request().method()==='POST'){writes.push(r.request().postDataJSON());return r.fulfill({json:{ok:true}});}
  const q=new URL(r.request().url()).searchParams,view=q.get('view'),isOlder=!!q.get('before'),key=isOlder?older:id;requests.push(Object.fromEntries(q));
  if(view==='analytics')return r.fulfill({json:{rows:[],days:30,timezone:'UTC',asOf:date}});
  if(view==='inventory')return r.fulfill({json:{assets:[],inventories:[],pairs:[],events:[]}});
  if(view==='orders')return r.fulfill({json:{orders:[{id:key,email:isOlder?'older-order@example.invalid':'new-order@example.invalid',operation:'stock_buy',provider:'example',source_asset:'USD:BANK',source_units:'100',fee_units:'0',decimals:2,target_symbol:'TEST',state:'queued',funds_state:'held',created_at:date}],nextCursor:isOlder?null:id}});
  if(view==='deposits')return r.fulfill({json:{deposits:[{id:key,user_id:key,amount_usd:'1.00',status:'waiting',provider_id:isOlder?'old-invoice':'new-invoice',provider_payment_id:null,provider_status:null,reconciliation_status:'pending',credited_journal_id:null,created_at:date,callback_count:0,attention:'pending'}],nextCursor:isOlder?null:id}});
  if(view==='promotions')return r.fulfill({json:{settings:{signup_enabled:false,referral_enabled:false,signup_amount_cents:'100000',referral_amount_cents:'15000',revision:1},rewards:[{id:key,email:isOlder?'older-reward@example.invalid':'new-reward@example.invalid',kind:'invitee',amount_cents:'25000',email_verified:true,access_status:'active',status:q.get('status')||'pending',created_at:date,funding_id:key,provider_status:'finished',deposit_cents:'1025',referral_gross_cents:'50000',referral_unreversed_cents:'25000',referrer_invitees:'1',subject_id:key}],nextCursor:isOlder?null:id,limit:100,notice:'Promotional credits only'}});
  if(view==='deliveries')return r.fulfill({json:{messages:[{id:key,user_id:key,email:isOlder?'older-email@example.invalid':'new-email@example.invalid',type:'welcome',status:q.get('status')||'pending',attempts:0,last_error:null,created_at:date,accepted_at:null,next_attempt_at:date}],nextCursor:isOlder?null:id}});
  if(view==='history')return r.fulfill({json:{events:[]}});
  const filtered=q.get('search')==='not-found';
  return r.fulfill({json:{requests:filtered?[]:[{id:key,user_id:key,email:isOlder?'older-withdrawal@example.invalid':'new-withdrawal@example.invalid',asset:'USD:BANK',units:'100',decimals:2,state:'held',revision:0,decision:'pending',created_at:date}],nextCursor:filtered||isOlder?null:id,role:'super_admin',permissions:['customers','deposits','withdrawals','orders','analytics'],payoutsEnabled:false,outcomesEnabled:false}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#admin`);
 await selectAdminTool(page,'Withdrawals');await page.getByText('new-withdrawal@example.invalid',{exact:true}).first().waitFor();
 await page.getByRole('button',{name:'Load older withdrawals'}).click();await page.getByText('older-withdrawal@example.invalid',{exact:true}).waitFor();
 await page.getByLabel('Search withdrawals').fill('not-found');await page.getByRole('button',{name:'Apply withdrawal filters'}).click();await page.getByText('No withdrawal requests match the applied filters.').waitFor();assert.ok(requests.some(q=>q.view==='queue'&&q.search==='not-found'));
 await selectAdminTool(page,'Deposits');await page.getByText(/new-invoice/).waitFor();await page.getByRole('button',{name:'Load older deposits'}).click();await page.getByText(/old-invoice/).waitFor();
 await selectAdminTool(page,'Order recovery');await page.getByText('new-order@example.invalid').waitFor();await page.getByRole('button',{name:'Load older orders'}).click();await page.getByText('older-order@example.invalid').waitFor();
 await selectAdminTool(page,'Promotional rewards');await page.getByText('new-reward@example.invalid').waitFor();await page.getByText('Referral credits exceed this deposit; review.').first().waitFor();await page.getByText(/Recorded deposit: \$10.25 · Gross referral credits to both parties: \$500.00/).first().waitFor();await page.getByRole('button',{name:'Load older rewards'}).click();await page.getByText('older-reward@example.invalid').waitFor();
 await page.getByLabel('Reward status').selectOption('approved');await page.getByRole('button',{name:'Apply reward filters'}).click();assert.ok(requests.some(q=>q.view==='promotions'&&q.status==='approved'));
 const promo=page.getByRole('region',{name:'Promotional rewards administration'});await promo.getByLabel('Enable referral rewards for both people').check();page.once('dialog',async d=>{assert.match(d.message(),/automatically withdrawable/);await d.dismiss();});await promo.getByRole('button',{name:'Save settings'}).click();assert.equal(writes.length,0,'cancelling the warning must not save');page.once('dialog',d=>d.accept());await promo.getByRole('button',{name:'Save settings'}).click();await promo.getByText('Program settings saved. Existing reward amounts were not changed.').waitFor();assert.equal(writes.length,1);assert.equal(writes[0].referralEnabled,true);
 await selectAdminTool(page,'Email delivery');await page.getByText(/new-email@example.invalid/).waitFor();await page.getByRole('button',{name:'Load older messages'}).click();await page.getByText(/older-email@example.invalid/).waitFor();
 assert.deepEqual(errors,[]);console.log('PASS: withdrawal, deposit, order, reward and email queue paging and filters; HTTP mocked.');
}finally{await browser.close();}
