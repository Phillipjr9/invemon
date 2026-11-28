import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[];
 const customer='22222222-2222-4222-8222-222222222222',manager='11111111-1111-4111-8111-111111111111',now=new Date().toISOString();
 let staff=true,conflict=true,thread=null,messages=[],notices=[],dismissed=false;
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.route('**/api/**',r=>{
  const url=new URL(r.request().url()),view=url.searchParams.get('view'),path=url.pathname;
  if(path==='/api/account')return r.fulfill({json:{account:{serverUserId:staff?manager:customer,name:'Correspondence test',email:staff?'staff@example.invalid':'customer@example.invalid',emailVerified:true,mfaEnabled:true,adminRole:staff?'super_admin':null}}});
  if(path==='/api/admin'&&r.request().method()==='GET'){
   if(view==='analytics')return r.fulfill({json:{rows:[],days:30,timezone:'UTC',asOf:now}});
   if(view==='inventory')return r.fulfill({json:{assets:[],inventories:[],pairs:[],events:[]}});
   if(view==='orders')return r.fulfill({json:{orders:[]}});
   if(view==='customers')return r.fulfill({json:{customers:[{id:customer,email:'customer@example.invalid'}]}});
   if(view==='account')return r.fulfill({json:{customer:{id:customer,email:'customer@example.invalid'},balances:[]}});
   if(view==='customer-workspace')return r.fulfill({json:{customer:{id:customer,email:'customer@example.invalid'},balances:[],assets:[],payments:[],withdrawals:[],trades:[],adjustments:[],adjustmentsEnabled:false,limit:100}});
   if(view==='customer-management')return r.fulfill({json:{customer:{id:customer,email:'customer@example.invalid',profile:{name:'Customer'},access_status:'active',owner_id:manager,owner_revision:1},portfolios:[],owners:[],events:[],sessionCount:1,superAdmin:true}});
   if(view!=='communications')return r.fulfill({json:{requests:[],role:'super_admin',permissions:['customers']}});
  }
  if(path==='/api/admin'||path==='/api/communications'){
   if(r.request().method()==='POST'){
    const input=r.request().postDataJSON();writes.push(input);
    if(input.operation==='thread.create'&&conflict)return r.fulfill({status:409,json:{error:'Conversation changed. Reconcile before retrying.'}});
    if(input.operation==='thread.create'){thread={id:input.requestId,subject:input.subject,status:'open',revision:1};messages.push({id:input.requestId,actor_role:'staff',visibility:'public',message:input.message,created_at:now});}
    if(input.operation==='message.send'){messages.push({id:input.requestId,actor_role:staff?'staff':'customer',visibility:input.visibility||'public',message:input.message,created_at:now});thread.revision++;}
    if(input.operation==='notice.publish')notices.push({id:input.requestId,title:input.title,body:input.body,active:true,revision:1});
    if(input.operation==='notice.dismiss')dismissed=true;
    return r.fulfill({json:{saved:true,threadId:thread?.id||null,notice:'Saved securely. Email delivery is not guaranteed.'}});
   }
   const selected=url.searchParams.get('threadId');
   return r.fulfill({json:{threads:thread?[thread]:[],thread:selected?thread:null,messages:selected?messages.filter(m=>staff||m.visibility==='public'):[],notices:staff?notices:dismissed?[]:notices.filter(n=>n.active),nextCursor:null}});
  }
  if(path==='/api/activity')return r.fulfill({json:{entries:[],nextCursor:null,unreadCount:'0'}});
  if(path==='/api/balances')return r.fulfill({json:view==='activity'?{entries:[],nextCursor:null}:view==='portfolios'?{portfolios:[]}:{balances:[]}});
  if(path==='/api/funding')return r.fulfill({json:{liveEnabled:false,requests:[]}});
  if(path==='/api/inventory-trading')return r.fulfill({json:{enabled:false,pairs:[],trades:[]}});
  if(path==='/api/withdrawals')return r.fulfill({json:{submissionEnabled:false,requests:[],destinations:[],accounts:[]}});
  return r.fulfill({json:{}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';await page.goto(`${base}/#admin`);
 await page.getByRole('navigation',{name:'Administration',exact:true}).getByRole('button',{name:'Customers',exact:true}).click();await page.getByLabel('Find customer',{exact:true}).fill('customer@');await page.getByRole('button',{name:'Search customers',exact:true}).click();await page.getByRole('button',{name:'customer@example.invalid',exact:true}).click();
 let workspace=page.getByRole('region',{name:'Customer secure correspondence',exact:true}),form=workspace.getByRole('form',{name:'Manage customer correspondence',exact:true});await form.waitFor();
 await form.getByLabel('Conversation subject',{exact:true}).fill('Investment documentation');await form.getByLabel('Secure message',{exact:true}).fill('Please review your portfolio documents.');await form.getByLabel('Internal communication reason',{exact:true}).fill('Customer requested documentation review');await form.getByLabel('Confirm communication password',{exact:true}).fill('test password');await form.getByRole('button',{name:'Save secure communication',exact:true}).click();await workspace.getByRole('alert').waitFor();assert.equal(await form.getByLabel('Secure message',{exact:true}).isDisabled(),true);assert.equal(await form.getByLabel('Confirm communication password',{exact:true}).inputValue(),'');
 conflict=false;await form.getByLabel('Confirm communication password',{exact:true}).fill('test password');await form.getByRole('button',{name:'Retry same communication',exact:true}).click();await workspace.getByText('Please review your portfolio documents.',{exact:true}).waitFor();assert.equal(writes[0].requestId,writes[1].requestId);
 await form.getByLabel('Message visibility',{exact:true}).selectOption('internal');await form.getByLabel('Secure message',{exact:true}).fill('INTERNAL-DIAGNOSTIC');await form.getByLabel('Internal communication reason',{exact:true}).fill('Private diagnostic note for account team');await form.getByLabel('Confirm communication password',{exact:true}).fill('test password');await form.getByRole('button',{name:'Save secure communication',exact:true}).click();await workspace.getByText('INTERNAL-DIAGNOSTIC',{exact:true}).waitFor();
 await form.getByLabel('Communication operation',{exact:true}).selectOption('notice.publish');await form.getByLabel('Notice title',{exact:true}).fill('Portfolio reminder');await form.getByLabel('Notice text',{exact:true}).fill('Review <script>literal notice text</script> in your account.');await form.getByLabel('Internal communication reason',{exact:true}).fill('Publish requested customer account reminder');await form.getByLabel('Confirm communication password',{exact:true}).fill('test password');await form.getByRole('button',{name:'Save secure communication',exact:true}).click();await workspace.getByText('Portfolio reminder',{exact:true}).waitFor();
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px staff communications overflow`);}
 staff=false;await page.goto(`${base}/#dashboard?section=activity`);workspace=page.getByRole('region',{name:'Secure messages',exact:true});await workspace.getByRole('button',{name:'Investment documentation · open',exact:true}).click();await workspace.getByText('Please review your portfolio documents.',{exact:true}).waitFor();assert.equal(await workspace.getByText('INTERNAL-DIAGNOSTIC',{exact:true}).count(),0);assert.equal(await workspace.getByLabel('Message visibility',{exact:true}).count(),0);
 const banner=page.getByRole('region',{name:'Targeted account notices',exact:true});await banner.getByText('Review <script>literal notice text</script> in your account.',{exact:true}).waitFor();await banner.getByRole('button',{name:'Dismiss notice',exact:true}).click();await banner.waitFor({state:'detached'});
 form=workspace.getByRole('form',{name:'Reply to secure conversation',exact:true});await form.getByLabel('Secure message',{exact:true}).fill('Thank you, I will review them.');await form.getByRole('button',{name:'Save secure communication',exact:true}).click();await workspace.getByText('Thank you, I will review them.',{exact:true}).waitFor();assert.equal(writes.at(-1).operation,'message.send');assert.equal(writes.at(-1).currentPassword,undefined);assert.equal(writes.at(-1).visibility,'public');
 await form.getByLabel('Secure message',{exact:true}).fill('Unsaved message draft');page.removeAllListeners('dialog');page.once('dialog',d=>d.dismiss());await page.getByRole('complementary',{name:'Dashboard workspace navigation',exact:true}).getByRole('button',{name:'Portfolio',exact:true}).click();assert.equal(await form.getByLabel('Secure message',{exact:true}).inputValue(),'Unsaved message draft');await form.getByLabel('Secure message',{exact:true}).fill('');
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px customer communications overflow`);}
 assert.deepEqual(errors,[]);console.log('PASS: scoped secure correspondence UI, conflict-stable retries/password clearing, internal-note separation, targeted notices/plain text/dismissal, customer replies/draft guard and responsive themes. HTTP mocked.');
}finally{await browser.close();}
