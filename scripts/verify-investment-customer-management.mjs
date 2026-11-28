import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[];let conflict=true,role='super_admin',access='active',created=false;
 const customer='22222222-2222-4222-8222-222222222222',manager='11111111-1111-4111-8111-111111111111',now=new Date().toISOString();
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:manager,name:'Investment operations',email:'staff@example.invalid',emailVerified:true,mfaEnabled:true,adminRole:role}}}));
 await page.route('**/api/admin**',r=>{
  const view=new URL(r.request().url()).searchParams.get('view');
  if(r.request().method()==='POST'){const input=r.request().postDataJSON();writes.push(input);assert.equal(input.action,'customer-management');assert.equal(input.customerId,customer);if(conflict)return r.fulfill({status:409,json:{error:'Records changed. Reconcile before retrying.'}});if(input.operation==='portfolio.create')created=true;if(input.operation==='access.set')access=input.status;return r.fulfill({json:{saved:true,fundsChanged:false,tradesPlaced:false}});}
  if(view==='analytics')return r.fulfill({json:{rows:[],days:30,timezone:'UTC',asOf:now}});
  if(view==='inventory')return r.fulfill({json:{assets:[],inventories:[],pairs:[],events:[]}});
  if(view==='orders')return r.fulfill({json:{orders:[]}});
  if(view==='customers')return r.fulfill({json:{customers:[{id:customer,email:'investor@example.invalid'}]}});
  if(view==='account')return r.fulfill({json:{customer:{id:customer,email:'investor@example.invalid'},balances:[]}});
  if(view==='customer-workspace')return r.fulfill({json:{customer:{id:customer,email:'investor@example.invalid'},balances:[],assets:[],payments:[],withdrawals:[],trades:[],adjustments:[],adjustmentsEnabled:false,limit:100}});
  if(view==='communications')return r.fulfill({json:{threads:[],notices:[],thread:null,messages:[],nextCursor:null}});
  if(view==='customer-management')return r.fulfill({json:{customer:{id:customer,email:'investor@example.invalid',profile:{name:'Investor'},access_status:access,owner_id:manager,owner_revision:1},portfolios:created?[{id:customer,label:'Long-term crypto plan',strategy:'crypto',status:'open',revision:1,created_at:now}]:[],owners:[{id:manager,email:'manager@example.invalid'}],events:[],sessionCount:2,superAdmin:role==='super_admin'}});
  return r.fulfill({json:{requests:[],role,permissions:['customers']}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
 async function open(){await page.goto(`${base}/#admin`);await page.getByRole('navigation',{name:'Administration',exact:true}).getByRole('button',{name:'Customers',exact:true}).click();await page.getByLabel('Find customer',{exact:true}).fill('investor@');await page.getByRole('button',{name:'Search customers',exact:true}).click();await page.getByRole('button',{name:'investor@example.invalid',exact:true}).click();await page.getByRole('region',{name:'Investment customer management',exact:true}).getByRole('form',{name:'Manage investment customer',exact:true}).waitFor();}
 await open();const workspace=page.getByRole('region',{name:'Investment customer management',exact:true}),form=workspace.getByRole('form',{name:'Manage investment customer',exact:true});
 assert.deepEqual(await form.getByLabel('Investment option',{exact:true}).locator('option').evaluateAll(options=>options.map(o=>o.value)),['crypto','diversified','goal_based']);
 await form.getByLabel('Portfolio name',{exact:true}).fill('Long-term crypto plan');await form.getByLabel('Customer operation reason',{exact:true}).fill('Portfolio requested by customer');await form.getByLabel('Confirm customer operation password',{exact:true}).fill('test password');await form.getByRole('button',{name:'Save customer operation',exact:true}).click();await workspace.getByRole('alert').waitFor();assert.equal(await form.getByLabel('Portfolio name',{exact:true}).isDisabled(),true);assert.equal(await form.getByLabel('Confirm customer operation password',{exact:true}).inputValue(),'');
 conflict=false;await form.getByLabel('Confirm customer operation password',{exact:true}).fill('test password');await form.getByRole('button',{name:'Retry same customer operation',exact:true}).click();await workspace.getByText('Long-term crypto plan',{exact:true}).waitFor();assert.equal(writes[0].requestId,writes[1].requestId);
 await form.getByLabel('Customer operation',{exact:true}).selectOption('access.set');await form.getByLabel('Customer account status',{exact:true}).selectOption('suspended');await form.getByLabel('Customer operation reason',{exact:true}).fill('Account suspension requested for review');await form.getByLabel('Confirm customer operation password',{exact:true}).fill('test password');await form.getByRole('button',{name:'Save customer operation',exact:true}).click();await workspace.getByText('suspended',{exact:true}).waitFor();assert.equal(writes.at(-1).expectedStatus,'active');
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px investment management overflow`);}
 role='admin';await page.goto(`${base}/#dashboard`);await open();const options=await form.getByLabel('Customer operation',{exact:true}).locator('option').evaluateAll(options=>options.map(o=>o.value));assert.ok(!options.includes('owner.set'));assert.ok(!options.includes('access.set'));assert.ok(options.includes('portfolio.create'));assert.ok(options.includes('sessions.revoke'));assert.deepEqual(errors,[]);
 console.log('PASS: investment customer controls, no bank products, stable conflict retry/password clearing, suspension status, limited-role controls and 320–1440px themes. HTTP mocked.');
}finally{await browser.close();}
