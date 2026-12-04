import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
try{
 await Promise.all(['customer','super_admin'].map(async role=>{
  const page=await browser.newPage({viewport:{width:320,height:820}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   window.__tones=0;
   const NativeAudioContext=window.AudioContext;
   window.AudioContext=class extends NativeAudioContext{createOscillator(){window.__tones++;return super.createOscillator();}};
  });
  const events=[{event_id:'message:old',created_at:new Date().toISOString()}];let fail=false,polls=0;
  await page.route('**/api/**',async route=>{
   const url=new URL(route.request().url()),path=url.pathname.split('/').pop();let data,status=200;
   if(path==='account')data={account:{serverUserId:`${role}-id`,name:'Test User',email:'test@example.invalid',...(role==='super_admin'?{adminRole:'super_admin'}:{})}};
   else if(path==='support'&&url.searchParams.get('view')==='message-alerts'){polls++;data=fail?{error:'offline'}:{events:[...events],serverTime:new Date().toISOString()};if(fail)status=503;}
   else if(path==='support'&&url.searchParams.get('view')==='contact-numbers')data={numbers:[],revision:1,canEdit:false};
   else if(path==='support')data={staff:role==='super_admin',tickets:[]};
   else if(path==='admin'&&!url.search)data={requests:[],role:'super_admin',permissions:[],actorId:'11111111-1111-4111-8111-111111111111',payoutsEnabled:false,outcomesEnabled:false};
   else if(path==='goals')data={goals:[]};else if(path==='team')data={members:[],events:[]};else if(path==='balances')data={balances:[],entries:[]};else if(path==='activity')data={entries:[],unreadCount:'0'};else if(path==='communications')data={notices:[]};
   else{data={error:'Unavailable in test'};status=503;}
   await route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto(`${base}/#${role==='customer'?'dashboard':'admin'}`);await page.getByRole('button',{name:'Reject optional tags'}).click();
  await page.waitForFunction(()=>Boolean(document.querySelector('.message-alerts-trigger')));await page.waitForTimeout(400);assert.ok(polls>=1);
  const trigger=page.getByRole('button',{name:'Message notifications',exact:true});await trigger.click();
  assert.equal(await page.getByText('Your conversations are available in Messages.').count(),1);
  await page.getByRole('button',{name:'Enable notification sound'}).click();assert.equal(await page.evaluate(()=>window.__tones),1);
  await page.getByRole('button',{name:'Close message notifications'}).click();
  events.unshift({event_id:'message:older',created_at:'2000-01-01T00:00:00.000Z'});
  events.unshift({event_id:'message:new',created_at:new Date().toISOString()});
  await page.getByRole('button',{name:'Message notifications, 1 new'}).waitFor({timeout:20000});
  assert.equal(await page.getByText('1 new message since you opened this page.').count(),1);assert.equal(await page.evaluate(()=>window.__tones),2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByRole('button',{name:'Turn notification sound off'}).click();
  events.unshift({event_id:'message:next',created_at:new Date().toISOString()});
  await page.getByRole('button',{name:'Message notifications, 2 new'}).waitFor({timeout:20000});assert.equal(await page.evaluate(()=>window.__tones),2);
  await page.getByRole('button',{name:'Close message notifications'}).click();
  if(role==='customer'){
   await page.evaluate(()=>window.location.hash='dashboard?section=goals');
   await page.getByRole('button',{name:'Create goal'}).click();await page.getByLabel('Goal name').fill('Unfinished goal');
  }else{
   await page.getByLabel('Choose administration workspace').selectOption('team');
   await page.getByLabel('Team member role').fill('Unfinished role');
  }
  await page.getByRole('button',{name:'Message notifications, 2 new'}).click();
  page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'Open messages',exact:true}).click();assert.ok(page.url().includes(role==='customer'?'#dashboard':'#admin'));
  page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Open messages',exact:true}).click();await page.waitForURL('**/#support');
  assert.equal(await page.getByRole('button',{name:'Message notifications',exact:true}).count(),1);
  assert.deepEqual(errors,[]);await page.close();console.log(`PASS: ${role} message badge, popup, sound enable/mute and guarded navigation`);
 }));
}finally{await browser.close();}
