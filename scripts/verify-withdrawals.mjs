import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1050}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 let enabled=false,saved=false,requested=false,cancelled=false,failRequest=true;const keys=[],timelineQueries=[];
 const id='11111111-1111-4111-8111-111111111111',requestId='22222222-2222-4222-8222-222222222222';
 await page.route('**/api/inventory-trading',r=>r.fulfill({json:{enabled:false,pairs:[],trades:[]}}));
 await page.route('**/api/orders',r=>r.fulfill({json:{orders:[],accounts:[],executionEnabled:false,quoteEnabled:false}}));
 await page.route('**/api/activity**',r=>r.fulfill({json:{entries:[],nextCursor:null,unreadCount:'0'}}));
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',email:'withdrawal@example.invalid',name:'Test Customer'}}}));
 await page.route('**/api/withdrawals**',r=>{
  const query=new URL(r.request().url()).searchParams;if(query.get('view')==='timeline'){timelineQueries.push(Object.fromEntries(query));return r.fulfill({json:{events:[{kind:query.get('before')?'funds_held':'review_approved',occurred_at:'2026-11-27T10:00:00.000001Z'}],nextCursor:query.get('before')?null:'timeline-cursor'}});}
  if(r.request().method()==='POST'){
   const input=r.request().postDataJSON();
   if(input.action==='save-destination'){assert.equal(input.account,'123456789');saved=true;return r.fulfill({status:201,json:{id}});}
   if(input.action==='request'){keys.push(input.requestKey);assert.equal(input.amount,'25.00');if(failRequest){failRequest=false;return r.fulfill({status:503,json:{error:'Uncertain response'}});}requested=true;return r.fulfill({status:201,json:{id:requestId}});}
   if(input.action==='cancel'){cancelled=true;return r.fulfill({json:{cancelled:true}});}
  }
  return r.fulfill({json:{submissionEnabled:enabled,destinationStorageEnabled:true,accounts:[{id:'account',asset:'USD:BANK',available_units:requested&&!cancelled?'7500':'10000',reserved_units:requested&&!cancelled?'2500':'0',decimals:2}],destinations:saved?[{id,label:'My bank',asset:'USD:BANK',kind:'ach',masked:'ACH · …6789'}]:[],requests:requested?[{id:requestId,asset:'USD:BANK',units:'2500',decimals:2,state:cancelled?'released':'held',decision:'pending',label:'My bank',masked:'ACH · …6789',created_at:'2026-11-27T10:00:00Z'}]:[]}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#withdrawals`);await page.getByRole('heading',{name:'Saved destinations'}).waitFor();assert.equal(await page.getByRole('button',{name:'Submit withdrawal request'}).isDisabled(),true);
 await page.getByText('Add a destination',{exact:true}).click();await page.getByLabel('Destination label').fill('My bank');await page.getByLabel('Destination method',{exact:true}).selectOption('ach');await page.getByLabel('Destination asset',{exact:true}).selectOption('USD:BANK');
 for(const [name,value]of [['Account holder','Test Customer'],['Bank name','Test bank'],['US routing number','021000021'],['Bank account number','123456789'],['Confirm password to save destination','test password']])await page.getByLabel(name,{exact:true}).fill(value);
 await page.getByRole('button',{name:'Save destination',exact:true}).click();await page.getByText('Destination saved. No payment was sent.',{exact:true}).waitFor();assert.equal(await page.getByLabel('Confirm password to save destination').inputValue(),'');assert.equal(await page.getByLabel('Bank account number',{exact:true}).inputValue(),'');
 enabled=true;await page.getByRole('button',{name:'Refresh withdrawals'}).click();await page.getByRole('button',{name:'Submit withdrawal request'}).waitFor();await page.getByLabel('Payout destination',{exact:true}).selectOption(id);await page.getByLabel('Withdrawal amount',{exact:true}).fill('25.00');await page.getByLabel('Confirm password for withdrawal').fill('test password');page.on('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Submit withdrawal request'}).click();await page.getByRole('alert').filter({hasText:'Uncertain response'}).waitFor();assert.equal(await page.getByLabel('Withdrawal amount',{exact:true}).isDisabled(),true);assert.equal(await page.getByLabel('Confirm password for withdrawal').inputValue(),'');await page.reload();await page.getByRole('button',{name:'Retry same withdrawal request'}).waitFor();assert.equal(await page.getByLabel('Withdrawal amount',{exact:true}).inputValue(),'25.00');assert.equal(await page.getByLabel('Confirm password for withdrawal').inputValue(),'');await page.getByLabel('Confirm password for withdrawal').fill('test password');await page.getByRole('button',{name:'Retry same withdrawal request'}).click();await page.getByText('Pending review',{exact:true}).waitFor();assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
 await page.getByRole('button',{name:'View recorded timeline',exact:true}).click();const timeline=page.getByRole('region',{name:`Recorded timeline for withdrawal ${requestId}`});await timeline.getByText('Review recorded as approved. Approval is not payment.').waitFor();await timeline.getByRole('button',{name:'Load older timeline events'}).click();await timeline.getByText('Request recorded; funds reserved. No payment was sent by this step.').waitFor();assert.equal(timelineQueries.at(-1).id,requestId);assert.equal(timelineQueries.at(-1).before,'timeline-cursor');
 await page.getByRole('button',{name:'Cancel request',exact:true}).click();await page.getByLabel('Password to cancel withdrawal').fill('test password');await page.getByRole('button',{name:'Confirm cancellation',exact:true}).click();await page.getByText('Cancelled',{exact:true}).waitFor();
 for(const theme of ['light','dark'])for(const width of [1440,390,320]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1050});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await page.setViewportSize({width:1440,height:1050});await page.evaluate(()=>document.documentElement.dataset.theme='light');await page.screenshot({path:'.playwright/withdrawal-customer-desktop.png',fullPage:true});
 assert.deepEqual(errors,[]);console.log('PASS: withdrawal disabled gate, destination save/field clearing, stable-key retry, cancellation and light/dark 320–1440px. HTTP mocked.');
}finally{await browser.close();}
