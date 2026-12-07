import {selectAdminTool} from './admin-navigation-helpers.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[];
 page.on('pageerror',e=>errors.push(e.message));let role='super_admin',conflict=true,unconfirmed=false;let accessGate=null;
 const id='22222222-2222-4222-8222-222222222222';
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:id,name:'Staff browser test',email:'staff@example.invalid',emailVerified:true,mfaEnabled:true,adminRole:role}}}));
 await page.route('**/api/admin**',async r=>{
  if(r.request().method()==='POST'){
   const input=r.request().postDataJSON();writes.push(input);assert.equal(input.action,'staff-management');assert.equal(input.currentPassword,'test password');
   if(conflict)return r.fulfill({status:409,json:{error:'Access changed. Review the latest revision.'}});
   return r.fulfill({json:{id,saved:true,emailStatus:unconfirmed?'retry_required':input.operation==='user.create'?'requested':'not_requested'}});
  }
  const view=new URL(r.request().url()).searchParams.get('view');
  if(view==='analytics')return r.fulfill({json:{rows:[],days:30,timezone:'UTC',asOf:new Date().toISOString()}});
  if(view==='inventory')return r.fulfill({json:{assets:[],inventories:[],pairs:[],events:[]}});
  if(view==='orders')return r.fulfill({json:{orders:[]}});
  if(view==='deposits')return r.fulfill({json:{deposits:[]}});
  if(view==='staff'){const params=new URL(r.request().url()).searchParams,older=!!params.get('usersBefore'),olderEvents=!!params.get('eventsBefore');return r.fulfill({json:{users:[{id:older?'33333333-3333-4333-8333-333333333333':id,email:older?'older@example.invalid':'customer@example.invalid',name:'Customer',active:null,permissions:null,revision:0,email_verified_at:null,mfa_enabled:false,bootstrap:false,legacyAdmin:false}],events:olderEvents?[{id:'44444444-4444-4444-8444-444444444444',actor_id:id,user_id:id,action:'user.create',payload:{reason:'Older test event'},created_at:'2026-01-01T00:00:00Z'}]:[],usersNextCursor:older?null:id,eventsNextCursor:olderEvents?null:id,permissions:['customers','deposits','withdrawals','orders','analytics'],emailConfigured:true,limit:100}});}
  if(accessGate){await accessGate;}
  return r.fulfill({json:{requests:[],role,permissions:role==='super_admin'?['customers','deposits','withdrawals','orders','analytics']:['customers']}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';await page.goto(`${base}/#admin`);
 const nav=page.getByRole('navigation',{name:'Administration',exact:true});await selectAdminTool(page,'Users & staff');
 const workspace=page.getByRole('region',{name:'Users and staff management',exact:true});await workspace.getByText('Accounts and access',{exact:true}).waitFor();
 const form=workspace.getByRole('form',{name:'Manage users and staff',exact:true});
 await workspace.getByRole('button',{name:'Load older accounts'}).click();await workspace.locator('tr').filter({hasText:'older@example.invalid'}).waitFor();await workspace.getByRole('button',{name:'Load older management events'}).click();await workspace.getByText('Older test event',{exact:true}).waitFor();
 await form.getByLabel('New account name',{exact:true}).fill('Invited Customer');await form.getByLabel('New account email',{exact:true}).fill('invite@example.invalid');await form.getByLabel('Account management reason',{exact:true}).fill('Approved account creation for customer');await form.getByLabel('Confirm management password',{exact:true}).fill('test password');if(await form.getByLabel('Initial account password',{exact:true}).count())await form.getByLabel('Initial account password',{exact:true}).fill('Initial account password!');
 assert.equal(await form.getByRole('checkbox',{name:'Send account email and verification link',exact:true}).isChecked(),false);page.on('dialog',d=>d.accept());await form.getByRole('button',{name:'Save account operation',exact:true}).click();await workspace.getByRole('alert').waitFor();
 assert.equal(await form.getByLabel('Confirm management password',{exact:true}).inputValue(),'');assert.equal(await form.getByLabel('New account email',{exact:true}).isDisabled(),true);
 conflict=false;await form.getByLabel('Confirm management password',{exact:true}).fill('test password');if(await form.getByLabel('Initial account password',{exact:true}).count())await form.getByLabel('Initial account password',{exact:true}).fill('Initial account password!');await form.getByRole('button',{name:'Retry same account operation',exact:true}).click();await workspace.getByRole('status').filter({hasText:'Saved account'}).waitFor();assert.equal(writes[0].requestId,writes[1].requestId);assert.equal(writes[1].role,'customer');assert.equal(writes[1].sendEmail,false);assert.equal(writes[1].initialPassword,'Initial account password!');
 await form.getByLabel('Account operation',{exact:true}).selectOption('staff.set');await form.getByLabel('Managed account',{exact:true}).selectOption(id);await form.getByLabel('Account role',{exact:true}).selectOption('admin');
 await form.getByRole('checkbox',{name:/Customer records/}).check();await form.getByLabel('Account management reason',{exact:true}).fill('Grant customer-only limited support access');await form.getByLabel('Confirm management password',{exact:true}).fill('test password');if(await form.getByLabel('Initial account password',{exact:true}).count())await form.getByLabel('Initial account password',{exact:true}).fill('Initial account password!');await form.getByRole('button',{name:'Save account operation',exact:true}).click();await workspace.getByRole('status').filter({hasText:'Existing sessions were revoked'}).waitFor();assert.deepEqual(writes.at(-1).permissions,['customers']);assert.equal(writes.at(-1).revision,0);
 await form.getByLabel('Account operation',{exact:true}).selectOption('invite.email');
 await form.getByLabel('New account name',{exact:true}).fill('Invited Team Member');await form.getByLabel('New account email',{exact:true}).fill('staff-invitation@example.invalid');await form.getByLabel('Account role',{exact:true}).selectOption('admin');await form.getByRole('checkbox',{name:/Customer records/}).check();await form.getByLabel('Account management reason',{exact:true}).fill('Invite a restricted team member');await form.getByLabel('Confirm management password',{exact:true}).fill('test password');
 await form.getByRole('button',{name:'Send invitation',exact:true}).click();await workspace.getByRole('status').filter({hasText:'provider acceptance does not confirm inbox delivery'}).waitFor();assert.equal(writes.at(-1).sendEmail,true);assert.equal(writes.at(-1).role,'admin');assert.deepEqual(writes.at(-1).permissions,['customers']);assert.equal(writes.at(-1).initialPassword,'');
 await form.getByLabel('Account operation',{exact:true}).selectOption('setup.send');await form.getByText(/Sending new links replaces earlier setup/).waitFor();await form.getByLabel('Managed account',{exact:true}).selectOption(id);await form.getByLabel('Account management reason',{exact:true}).fill('Help recipient recover account access');await form.getByLabel('Confirm management password',{exact:true}).fill('test password');unconfirmed=true;await form.getByRole('button',{name:'Save account operation',exact:true}).click();await workspace.getByRole('status').filter({hasText:'one or more email requests were unconfirmed'}).waitFor();await workspace.getByText(/a new request replaces earlier links/).waitFor();unconfirmed=false;
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px staff overflow`);}
 await page.screenshot({path:'.playwright/admin-staff-management.png',fullPage:true});
 role='admin';let releaseAccess;accessGate=new Promise(resolve=>{releaseAccess=resolve;});await page.reload();
 await page.waitForFunction(()=>document.querySelector('h1')?.textContent==='Your operations, at a glance.');
 for(const name of ['Customers','Deposits','Withdrawals','Users & staff'])assert.equal(await nav.getByRole('button',{name,exact:true,includeHidden:true}).count(),0,'no privileged navigation before authorization');
 releaseAccess();accessGate=null;await nav.getByRole('button',{name:'Customers',exact:true,includeHidden:true}).waitFor({state:'attached'});
 for(const name of ['Users & staff','Deposits','Withdrawals','Order recovery','Inventory & pricing','Bank instructions'])assert.equal(await nav.getByRole('button',{name,exact:true,includeHidden:true}).count(),0);
 await selectAdminTool(page,'My customer invitations');
 await workspace.getByRole('heading',{name:'My customer invitations',exact:true}).waitFor();
 assert.equal(await form.getByLabel('Account role',{exact:true}).count(),0);
 assert.deepEqual(await form.getByLabel('Account operation',{exact:true}).locator('option').evaluateAll(options=>options.map(o=>o.value)),['user.create','invite.email','setup.send']);
 await form.getByLabel('New account name',{exact:true}).fill('Limited Customer');await form.getByLabel('New account email',{exact:true}).fill('limited-customer@example.invalid');await form.getByLabel('Account management reason',{exact:true}).fill('Create an invited customer account');await form.getByLabel('Confirm management password',{exact:true}).fill('test password');if(await form.getByLabel('Initial account password',{exact:true}).count())await form.getByLabel('Initial account password',{exact:true}).fill('Initial account password!');
 conflict=true;await form.getByRole('button',{name:'Save account operation',exact:true}).click();await workspace.getByRole('alert').waitFor();
 const limitedRequest=writes.at(-1).requestId;assert.equal(await form.getByLabel('Confirm management password',{exact:true}).inputValue(),'');
 conflict=false;await form.getByLabel('Confirm management password',{exact:true}).fill('test password');if(await form.getByLabel('Initial account password',{exact:true}).count())await form.getByLabel('Initial account password',{exact:true}).fill('Initial account password!');await form.getByRole('button',{name:'Retry same account operation',exact:true}).click();await workspace.getByRole('status').filter({hasText:'Saved account'}).waitFor();
 assert.equal(writes.at(-1).requestId,limitedRequest);assert.equal(writes.at(-1).operation,'user.create');assert.equal(writes.at(-1).role,'customer');assert.deepEqual(writes.at(-1).permissions,[]);
 await form.getByLabel('Account operation',{exact:true}).selectOption('invite.email');
 assert.equal(await form.getByLabel('Initial account password',{exact:true}).count(),0);
 await form.getByLabel('New account name',{exact:true}).fill('Email Invited Customer');await form.getByLabel('New account email',{exact:true}).fill('email-invite@example.invalid');await form.getByLabel('Account management reason',{exact:true}).fill('Invite a new customer by email');await form.getByLabel('Confirm management password',{exact:true}).fill('test password');
 await form.getByRole('button',{name:'Send invitation',exact:true}).click();await workspace.getByRole('status').filter({hasText:'provider acceptance does not confirm inbox delivery'}).waitFor();
 assert.equal(writes.at(-1).operation,'user.create');assert.equal(writes.at(-1).sendEmail,true);assert.equal(writes.at(-1).initialPassword,'');assert.equal(writes.at(-1).role,'customer');assert.deepEqual(writes.at(-1).permissions,[]);
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px limited invitation overflow`);}
 assert.deepEqual(errors,[]);console.log('PASS: Super Admin and limited Admin email invitations, staff permissions, stable conflict retries, password clearing, permission-scoped navigation and responsive themes. HTTP mocked.');
}finally{await browser.close();}
