import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',err=>errors.push(err.message));
 const id='11111111-1111-4111-8111-111111111111';
 const account={serverUserId:'customer',name:'Taylor',email:'taylor@example.com',plan:'Free',risk:'Balanced',country:'United States'};
 const ticket={id,subject:'Workspace question',message:'How can I load my saved workspace?',status:'open',revision:1,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
 const messages=[];let staff=false,conflict=false,submissions=[],canEdit=false,phones=[],phoneRevision=1;
 await page.route('**/api/inventory-trading',r=>r.fulfill({json:{enabled:false,pairs:[],trades:[]}}));
 await page.route('**/api/orders',r=>r.fulfill({json:{orders:[],accounts:[],executionEnabled:false,quoteEnabled:false}}));
 await page.route('**/api/activity**',r=>r.fulfill({json:{entries:[],nextCursor:null,unreadCount:'0'}}));
 await page.route('**/api/account',route=>{
  if(route.request().method()==='POST'&&route.request().postDataJSON().action==='support'){
   const data=route.request().postDataJSON();ticket.subject=data.subject;ticket.message=data.message;ticket.revision=1;messages.length=0;
   return route.fulfill({status:201,json:{id:ticket.id}});
  }
  return route.fulfill({json:{account}});
 });
 await page.route('**/api/support*',async route=>{
  const req=route.request();
  if(req.method()==='GET'&&req.url().includes('view=message-alerts'))return route.fulfill({json:{events:[],serverTime:new Date().toISOString()}});
  if(req.method()==='GET'&&req.url().includes('view=contact-numbers'))return route.fulfill({json:{numbers:phones,revision:phoneRevision,canEdit}});
  if(req.method()==='GET')return route.fulfill({json:req.url().includes('?id=')?{staff,ticket,messages}:{staff,tickets:[{...ticket,...(staff?{customer_email:account.email}:{})}]}});
  const input=req.postDataJSON();submissions.push(input);
  if(input.action==='contact-numbers'){phones=input.numbers;phoneRevision++;return route.fulfill({json:{numbers:phones,revision:phoneRevision}});}
  if(conflict)return route.fulfill({status:409,json:{error:'This request changed on another device. Reload before replying.'}});
  ticket.revision++;
  if(input.action==='status')ticket.status=input.status;
  else messages.push({id:`note-${ticket.revision}`,actor_role:staff?'staff':'customer',message:input.message,visibility:input.visibility,created_at:new Date().toISOString()});
  return route.fulfill({json:{ticket}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
 await page.goto(`${base}/#support`);
 await page.getByRole('button',{name:'Reject optional tags'}).click();
 await page.getByRole('button',{name:/Workspace question/}).click();
 await page.getByText('How can I load my saved workspace?',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Visibility',{exact:true}).count(),0);
 await page.getByLabel('Your reply',{exact:true}).fill('<img src=x onerror="window.__xss=true"> Can you help?');
 await page.getByRole('button',{name:'Send reply',exact:true}).click();
 await page.getByText('<img src=x onerror="window.__xss=true"> Can you help?',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.__xss),undefined);assert.equal(await page.locator('.support-message img').count(),0);
 await page.getByLabel('Your reply',{exact:true}).fill('Draft while waiting');
 ticket.revision++;messages.push({id:'staff-poll',actor_role:'staff',message:'A new reply arrived.',visibility:'public',created_at:new Date().toISOString()});
 await page.getByText('A new reply arrived.',{exact:true}).waitFor({timeout:20000});
 assert.equal(await page.getByLabel('Your reply',{exact:true}).inputValue(),'Draft while waiting');
 conflict=true;
 await page.getByLabel('Your reply',{exact:true}).fill('A second reply.');
 await page.getByRole('button',{name:'Send reply',exact:true}).click();
 await page.getByRole('alert').waitFor();assert.equal(await page.getByLabel('Your reply',{exact:true}).inputValue(),'A second reply.');
 assert.equal(submissions.at(-1).revision,ticket.revision);
 conflict=false;staff=true;
 await page.reload();await page.getByRole('heading',{name:'Customer conversations.'}).waitFor();
 await page.getByRole('button',{name:/Workspace question/}).click();
 await page.getByLabel('Visibility',{exact:true}).selectOption('internal');
 await page.getByLabel('Internal note',{exact:true}).fill('Private staff diagnostic');
 await page.getByLabel('Confirm staff password',{exact:true}).fill('example long password');
 await page.getByRole('button',{name:'Save internal note'}).click();
 await page.getByText('Private staff diagnostic',{exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('input[autocomplete="current-password"]')?.value==='');
 assert.equal(submissions.at(-1).visibility,'internal');assert.equal(await page.getByLabel('Confirm staff password',{exact:true}).inputValue(),'');
 canEdit=true;await page.reload();await page.getByText('Manage contact numbers').click();
 await page.getByRole('button',{name:'Add number'}).click();await page.getByLabel('Label',{exact:true}).fill('Main line');await page.getByLabel('Phone number').fill('+1 202 555 0100');await page.getByLabel('Reason for change').fill('Publish a verified number');await page.getByRole('button',{name:'Save numbers'}).click();await page.getByText('Contact numbers saved.').waitFor();
 assert.equal(await page.getByRole('link',{name:'+1 202 555 0100'}).getAttribute('href'),'tel:+12025550100');
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  for(const width of [1440,768,390,320]){
   await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`Support overflow ${theme} ${width}`);
  }
 }
 staff=false;canEdit=false;await page.reload();await page.getByRole('heading',{name:'Your conversations',exact:true}).waitFor();
 await page.getByText('Start a conversation').click();await page.getByLabel('Subject',{exact:true}).fill('Deposit question');await page.getByLabel('Your message',{exact:true}).fill('Can you explain the deposit process?');await page.getByRole('button',{name:'Send message',exact:true}).click();
 await page.getByText('Can you explain the deposit process?',{exact:true}).waitFor();await page.getByRole('heading',{name:'Deposit question'}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS: customer/staff messaging UI, plain-text replies, conflict retains draft, internal notes, password clearing, contact number editing, light/dark 320–1440px. HTTP mocked; access isolation tested at API layer.');
}finally{await browser.close();}
