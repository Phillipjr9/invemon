import {selectAdminTool} from './admin-navigation-helpers.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>localStorage.setItem('invemon-optional-tags-v1','rejected'));
 const id='11111111-1111-4111-8111-111111111111',actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',customer='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source='cccccccc-cccc-4ccc-8ccc-cccccccccccc';let records=0;
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:actor,name:'Test',email:'test@example.invalid',adminRole:'super_admin'}}}));
 await page.route('**/api/admin**',r=>{
  const u=new URL(r.request().url());if(r.request().method()==='POST'){const input=r.request().postDataJSON();if(input.operation==='prepare')return r.fulfill({json:{destination:{kind:'wire',asset:'USD:BANK',details:{holder:'Customer',bankName:'Bank',routing:'123456789',account:'1234',accountType:'checking'}},counterparts:[{id:source,kind:'custody',asset:'USD:BANK'}]}});if(input.operation==='record-sent'){records++;return r.fulfill({json:{ok:true}});}return r.fulfill({json:{ok:true}});}
  if(u.searchParams.get('view')==='inventory')return r.fulfill({json:{assets:[],inventories:[],pairs:[],events:[],tradingEnabled:false}});
  if(u.searchParams.get('view')==='orders')return r.fulfill({json:{orders:[],nextCursor:null}});
  if(u.searchParams.get('view')==='signups')return r.fulfill({json:{notifications:[],nextCursor:null,unreadCount:0,notice:''}});
  if(u.searchParams.get('view')==='history')return r.fulfill({json:{events:[]}});
  if(u.searchParams.get('view')==='analytics')return r.fulfill({json:{rows:[],days:30,timezone:'UTC'}});
  return r.fulfill({json:{requests:[{id,user_id:customer,email:'customer@example.invalid',asset:'USD:BANK',units:'1000',decimals:2,state:'held',revision:1,decision:'approved',payout_actor_id:null,payout_recorded:false,created_at:'2026-11-27T10:00:00Z'}],nextCursor:null,role:'super_admin',permissions:['withdrawals'],actorId:actor,payoutsEnabled:true,outcomesEnabled:false}});
 });
 page.on('dialog',d=>d.accept());await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#admin`);await page.getByText('Loaded withdrawals',{exact:true}).waitFor();await selectAdminTool(page,'Withdrawals');await page.getByRole('button',{name:'Review 11111111'}).click();
 const pane=page.getByRole('region',{name:'Manual external payout'});await pane.getByText('Uncertain transfer investigation').click();await pane.getByText(/Do not send again/).waitFor();await pane.getByLabel('Current password to prepare and reveal destination').fill('test password');await pane.getByRole('button',{name:'Prepare payout and reveal destination'}).click();
 const record=pane.getByRole('button',{name:'Record transfer as sent'});await record.waitFor();assert.equal(await record.isDisabled(),true);await pane.getByLabel(/I checked the request amount/).check();await pane.getByLabel(/I checked the correct business source/).check();await pane.getByLabel(/The transfer was already sent/).check();assert.equal(await record.isDisabled(),false);
 await pane.getByLabel('External transfer reference').fill('reference-123');await pane.getByLabel('Matching business custody or clearing account').selectOption(source);await pane.getByLabel('Current password',{exact:true}).fill('test password');await record.click();await page.waitForTimeout(200);assert.equal(records,1);assert.deepEqual(errors,[]);console.log('PASS: manual payout investigation guide and UI checklist before recording. HTTP mocked.');
}finally{await browser.close();}
