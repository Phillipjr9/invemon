import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1100}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let role='super_admin',members=[],failSave=true,calls=[],failRead=false,malformed=false;
 await page.route('https://upload.wikimedia.org/**',r=>r.abort());
 await page.route('**/api/**',r=>r.fulfill({json:{}}));
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'11111111-1111-4111-8111-111111111111',name:'Team editor',email:'staff@example.com',adminRole:role,emailVerified:true,mfaEnabled:true}}}));
 await page.route('**/api/admin**',r=>r.fulfill({json:{requests:[],role,permissions:[],rows:[],assets:[],inventories:[],pairs:[],events:[],tradingEnabled:false}}));
 await page.route('**/api/team**',r=>{
  if(r.request().method()==='GET'&&failRead)return r.fulfill({status:503,json:{error:'Test database outage'}});
  if(r.request().method()==='GET'&&malformed)return r.fulfill({json:{}});
  if(r.request().method()==='GET')return r.fulfill({json:new URL(r.request().url()).searchParams.get('manage')==='true'?{members,events:[]}:{members:members.filter(m=>m.published)}});
  const input=r.request().postDataJSON();calls.push(input);if(failSave)return r.fulfill({status:409,json:{error:'Profile changed. Retry or reconcile.'}});
  const member={...input,image_credit:input.imageCredit,sort_order:input.sortOrder,revision:input.revision+1};members=[...members.filter(m=>m.id!==input.id),member];return r.fulfill({json:{id:input.id,revision:member.revision}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
 await page.goto(base);await page.getByRole('heading',{name:'Teams we’re building.'}).waitFor();const building=page.getByRole('region',{name:'Teams we’re building',exact:true});assert.equal(await building.locator('article').count(),4);for(const name of ['Investment Research','Customer Support','Platform Engineering','Operations'])await building.getByRole('heading',{name,exact:true}).waitFor();assert.equal(await building.locator('img').count(),0);await page.getByText('Independent profiles for educational purposes.',{exact:true}).waitFor();
 const spotlight=page.getByRole('region',{name:'Investment Leaders Spotlight.'});assert.equal(await spotlight.locator('article').count(),5);assert.equal(await page.locator('#iv-team article').count(),4);await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'reduce'});await page.getByRole('button',{name:'Scroll Teams we’re building right',exact:true}).click();assert.ok(await building.evaluate(e=>e.scrollLeft>0));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.setViewportSize({width:1440,height:1100});
 for(const name of ['Warren Buffett','Ray Dalio','Mellody Hobson','Howard Marks','Cathie Wood'])await spotlight.getByRole('heading',{name,exact:true}).waitFor();
 failRead=true;await page.reload();await page.getByText('Published team profiles could not be loaded.',{exact:true}).waitFor();assert.equal(await building.locator('article').count(),4);
 failRead=false;malformed=true;await page.getByRole('button',{name:'Retry published profiles',exact:false}).click();await page.getByText('Published team profiles could not be loaded.',{exact:true}).waitFor();assert.equal(await building.locator('article').count(),4);
 malformed=false;await page.getByRole('button',{name:'Retry published profiles',exact:false}).click();await page.getByText('Published team profiles could not be loaded.',{exact:true}).waitFor({state:'hidden'});assert.equal(await building.locator('article').count(),4);
 await page.goto(`${base}/#admin`);await page.getByRole('navigation',{name:'Administration',exact:true}).getByRole('button',{name:'Homepage team',exact:true}).click();
 await page.getByText('No team members yet. Add your first genuine team member below.').waitFor();
 await page.getByLabel('Team member name',{exact:true}).fill('Actual Team Person');await page.getByLabel('Team member role',{exact:true}).fill('Chief Executive Officer');await page.getByLabel('Team member biography',{exact:true}).fill('A real team biography supplied with permission for publication.');await page.getByLabel('Team portrait URL',{exact:true}).fill('/assets/Phone-Mockup-B2GNQEM.png');await page.getByLabel('Team portrait credit',{exact:true}).fill('Business-owned portrait');await page.getByLabel('Team LinkedIn URL',{exact:true}).fill('https://www.linkedin.com/in/example-person/');await page.getByLabel('Publish team member',{exact:true}).check();await page.getByLabel('Confirm team affiliation and publishing rights',{exact:true}).check();await page.getByLabel('Team change reason',{exact:true}).fill('Publish genuine authorized team profile');await page.getByLabel('Team management current password',{exact:true}).fill('current test password');
 await page.getByRole('button',{name:'Save team profile',exact:true}).click();await page.getByRole('alert').filter({hasText:'Profile changed'}).waitFor();assert.equal(await page.getByLabel('Team management current password',{exact:true}).inputValue(),'');assert.equal(await page.getByLabel('Team member name',{exact:true}).isDisabled(),true);
 failSave=false;await page.getByLabel('Team management current password',{exact:true}).fill('current test password');await page.getByRole('button',{name:'Retry team save',exact:true}).click();await page.getByRole('status').filter({hasText:'Team profile saved'}).waitFor();assert.equal(calls[0].requestId,calls[1].requestId);assert.equal(calls[0].id,calls[1].id);
 await page.goto(base);await page.locator('#iv-team').getByRole('heading',{name:'Our Team.',exact:true}).waitFor();await page.locator('#iv-team').getByRole('heading',{name:'Actual Team Person',exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'Teams we’re building.',exact:true}).count(),0);assert.equal(await spotlight.locator('article').count(),5);
 for(const theme of ['light','dark'])for(const width of [320,768,1440]){await page.setViewportSize({width,height:900});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.locator('#iv-team').scrollIntoViewIfNeeded();if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))console.log('OVERFLOW',width,await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).map(el=>[el.tagName,el.className,el.getBoundingClientRect().right,el.tagName==='BUTTON'?el.textContent:'']).slice(0,20)));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}

 members=[...members,...[1,2].map(i=>({...members[0],id:'test-rail-'+i,name:'Authorized Team '+i}))];await page.setViewportSize({width:390,height:844});await page.reload();
 const teamRail=page.getByRole('region',{name:'Invemon team profiles',exact:true});await teamRail.getByRole('heading',{name:'Authorized Team 2',exact:true}).waitFor({state:'attached'});
 await page.emulateMedia({reducedMotion:'reduce'});
 for(const [rail,label] of [[teamRail,'Invemon team profiles'],[page.getByRole('region',{name:'Independent investor profiles',exact:true}),'Independent investor profiles']]){
 assert.ok(await rail.evaluate(e=>e.scrollWidth>e.clientWidth));assert.ok(await rail.evaluate(e=>e.getBoundingClientRect().height<700));
 await page.getByRole('button',{name:`Scroll ${label} right`,exact:true}).click();await page.waitForFunction(label=>document.querySelector(`[aria-label="${label}"]`).scrollLeft>0,label);
 await page.getByRole('button',{name:`Scroll ${label} left`,exact:true}).click();
 }
 assert.equal(await page.locator('.people-card .people-credit').count(),0);await page.getByText('Credits & references',{exact:true}).click();await page.getByRole('link',{name:'CC BY 3.0',exact:true}).waitFor();
 // No team-management navigation is mounted for a limited Admin.
 role='admin';await page.goto(`${base}/#admin`);await page.getByRole('heading',{name:'Your operations, at a glance.'}).waitFor();assert.equal(await page.getByRole('navigation',{name:'Administration',exact:true}).getByRole('button',{name:'Homepage team',exact:true}).count(),0);
 assert.deepEqual(errors,[]);console.log('PASS: distinct real-team/independent spotlight, Super Admin publication UI, stable conflict retry/password clearing, public updates and 320–1440px light/dark layouts (HTTP mocked).');
}finally{await browser.close();}
