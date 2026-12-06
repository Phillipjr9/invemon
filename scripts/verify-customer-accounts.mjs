import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 let account=null,balanceMalformed=false,balanceFails=false,cryptoFails=false,passwordCalls=0,securityFails=false,hasLedgerRecords=false,passwordFails=true,availabilityEnabled=false,availabilityFails=false;
 await page.route('**/api/funding',r=>r.fulfill(availabilityFails?{status:503,json:{error:'Status temporarily unavailable'}}:{json:{liveEnabled:availabilityEnabled,requests:[],environment:'production',configured:true}}));
 await page.route('**/api/withdrawals',r=>r.fulfill({json:{submissionEnabled:availabilityEnabled,destinationStorageEnabled:false,destinations:[],requests:[],accounts:[]}}));
 await page.route('**/api/inventory-trading',r=>r.fulfill({json:{enabled:false,pairs:[],trades:[]}}));
 await page.route('**/api/orders',r=>r.fulfill({json:{orders:[],accounts:[],executionEnabled:false,quoteEnabled:false}}));
 await page.route('**/api/activity**',r=>r.fulfill({json:{entries:hasLedgerRecords?[{id:'journal:11111111-1111-4111-8111-111111111111',created_at:'2026-11-27T10:00:00Z',kind:'accounting',title:'Accounting entry posted',description:'Posted accounting change; not independent proof of settlement.',reference:'11111111-1111-4111-8111-111111111111',destination:'activity',amounts:[{asset:'USD:BANK',units:'12345',decimals:2}],read:false}]:[],nextCursor:null,unreadCount:'0'}}));
 await page.route('**/api/communications**',r=>r.fulfill({json:{notices:[],threads:[],thread:null,messages:[],nextCursor:null}}));
 await page.route('**/api/balances**',r=>r.fulfill(r.request().url().includes('view=portfolio-summary')?{json:{holdings:hasLedgerRecords?[{asset:'USD:BANK',name:'US dollar balance',units:'12345',reservedUnits:'2345',unreservedUnits:'10000',decimals:2,priceUnits:'100000000',valueUnits:'12345000000',valuation:'recorded_usd',priceAsOf:null},{asset:'BTC:BITCOIN',name:'Bitcoin',units:'123456789012345678',reservedUnits:'0',unreservedUnits:'123456789012345678',decimals:8,priceUnits:null,valueUnits:null,valuation:'unavailable',priceAsOf:null}]:[],asOf:new Date().toISOString(),currency:'USD',valueDecimals:8,supportedValueUnits:hasLedgerRecords?'12345000000':'0',totalValueUnits:hasLedgerRecords?null:'0',unvaluedAssets:hasLedgerRecords?['BTC:BITCOIN']:[],pricingSource:'Recorded ledger',notice:'Estimates only'}}:r.request().url().includes('view=portfolios')?{json:{portfolios:[]}}:r.request().url().includes('view=activity')?{json:{entries:hasLedgerRecords?[{id:'11111111-1111-4111-8111-111111111111',created_at:'2026-11-27T10:00:00Z',reversal:false,changes:[{asset:'USD:BANK',units:'12345',decimals:2}]}]:[],nextCursor:null,notice:'Accounting entries only'}}:balanceMalformed?{json:{balances:[{asset:'USD:BANK',units:'broken',decimals:2}]}}:balanceFails?{status:503,json:{error:'Balance service unavailable'}}:{json:{balances:hasLedgerRecords?[{asset:'USD:BANK',units:'12345',reservedUnits:'2345',unreservedUnits:'10000',decimals:2},{asset:'BTC:BITCOIN',units:'123456789012345678',decimals:8}]:[],source:'ledger',liveEnabled:false}}));
 await page.route('https://s3.tradingview.com/**',r=>r.abort());
 await page.route('https://api.coinpaprika.com/**',r=>r.fulfill(cryptoFails?{status:503,json:{error:'Test provider outage'}}:{json:r.request().url().includes('/coins')?[{id:'btc-bitcoin',name:'Bitcoin',symbol:'BTC',rank:1,is_active:true,type:'coin'}]:[{id:'btc-bitcoin',name:'Bitcoin',symbol:'BTC',rank:1,quotes:{USD:{price:100,percent_change_24h:0}}}]}));
 await page.addInitScript(()=>{localStorage.setItem('invemon-account',JSON.stringify({name:'Spoofed User',email:'spoof@example.com'}));localStorage.setItem('invemon-dashboard:test@example.com',JSON.stringify({cash:999999,holdings:[{symbol:'BTC',units:100}],activity:[{title:'Fake deposit'}]}));});
 await page.route('**/api/account',async route=>{
  const input=route.request().method()==='POST'?route.request().postDataJSON():{};
  if(input.action==='register')account={name:input.name,email:input.email,serverUserId:'customer',emailVerified:false,country:'United States',risk:'Balanced'};
  if(input.action==='password'){passwordCalls++;if(passwordFails){await route.fulfill({status:400,json:{error:'Current password is incorrect.'}});return;}account=null;}
  if(input.action==='profile')account={...account,name:input.name,country:input.country,risk:input.risk};
  if(input.action==='delete'){await route.fulfill({status:409,json:{error:'This account has records that must be retained. Contact support.'}});return;}
  if(input.action==='security-overview'&&securityFails){await route.fulfill({status:503,json:{error:'Security overview unavailable'}});return;}
  if(input.action==='security-overview'){await route.fulfill({json:{sessions:[{id:'a'.repeat(64),created_at:'2026-11-27T10:00:00Z',expires_at:'2026-12-01T10:00:00Z',current:true}],sessionCount:1,events:[{action:'profile.updated',created_at:'2026-11-27T10:00:00Z'}]}});return;}
  await route.fulfill({json:{account}});
 });
 await page.route('**/api/mfa',r=>r.fulfill({json:{configured:false,enabled:false}}));
 let preferences={sign_in:false,support_received:true,workspace_saved:false};
 await page.route('**/api/notifications',r=>{if(r.request().method()==='POST')preferences=r.request().postDataJSON().preferences;return r.fulfill({json:{configured:false,history:[],preferences}});});
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
 await page.goto(`${base}/#dashboard`);await page.getByRole('region',{name:'Optional tag preferences'}).getByRole('button',{name:'Reject optional tags'}).click();await page.getByRole('heading',{name:'Your next chapter.'}).waitFor();
 assert.equal(await page.getByText('Spoofed User',{exact:true}).count(),0);
 await page.goto(`${base}/#signup`);await page.getByLabel('Full name',{exact:true}).fill('Account Owner');await page.getByLabel('Email address',{exact:true}).fill('test@example.com');await page.getByLabel('Password',{exact:true}).fill('long account password!');for(const checkbox of await page.locator('.signup-legal input[type=checkbox]').all())await checkbox.check();await page.getByRole('button',{name:'Create account',exact:true}).click();
 await page.getByRole('region',{name:'Portfolio summary'}).waitFor();
 await page.getByRole('region',{name:'Recorded cash balance'}).getByText('$0.00',{exact:true}).first().waitFor();
 await page.getByRole('contentinfo',{name:'Invemon platform footer'}).waitFor();
 const availability=page.getByRole('region',{name:'Account service availability'});
 await availability.getByRole('link',{name:'Crypto deposits: Not enabled',exact:true}).waitFor();
 availabilityEnabled=true;await availability.getByRole('button',{name:'Refresh availability'}).click();
 await availability.getByRole('link',{name:'Crypto deposits: Enabled · checks apply',exact:true}).waitFor();
 await availability.getByRole('link',{name:'Withdrawal requests: Enabled · checks apply',exact:true}).waitFor();
 availabilityFails=true;await availability.getByRole('button',{name:'Refresh availability'}).click();
 await availability.getByRole('link',{name:'Crypto deposits: Status unavailable',exact:true}).waitFor();
 availabilityFails=false;availabilityEnabled=false;await availability.getByRole('button',{name:'Refresh availability'}).click();
 await availability.getByRole('link',{name:'Crypto deposits: Not enabled',exact:true}).waitFor();

 for(const text of ['Fake deposit','999,999','Sample Portfolio','DEMO WORKSPACE'])assert.equal((await page.locator('body').innerText()).includes(text),false);
 await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('heading',{name:'Account & security'}).waitFor();
 for(const name of ['Save demo to cloud','Load cloud demo','Restore sample portfolio','Open sandbox checkout'])assert.equal(await page.getByRole('button',{name,exact:true}).count(),0);
 await page.getByLabel('Full name',{exact:true}).fill('Updated Owner');await page.getByRole('button',{name:'Save profile',exact:true}).click();await page.getByText('Profile saved. This does not place orders or change an investment allocation.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Send email verification link'}).click();await page.getByRole('status').filter({hasText:'Verification link requested'}).waitFor();
 await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.waitForTimeout(150);await page.screenshot({path:'.playwright/settings-profile.png',fullPage:true});
 await page.getByLabel('Full name',{exact:true}).fill('Unsaved Owner');page.once('dialog',d=>d.dismiss());await page.locator('.account-full-footer').getByRole('link',{name:/Need a hand/}).click();assert.equal(await page.getByLabel('Full name',{exact:true}).inputValue(),'Unsaved Owner');page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'Security',exact:true}).click();assert.equal(await page.getByLabel('Full name',{exact:true}).inputValue(),'Unsaved Owner');await page.getByLabel('Full name',{exact:true}).fill('Updated Owner');
 for(const settingsSection of ['Security','Notifications','Appearance','Data & privacy','Personal profile']){
  await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:settingsSection,exact:true}).click();
  if(settingsSection==='Security'){
   await page.getByText('This session',{exact:true}).waitFor();securityFails=true;await page.getByRole('button',{name:'Refresh sessions'}).click();await page.getByRole('alert').filter({hasText:'Security overview unavailable'}).waitFor();securityFails=false;await page.getByRole('button',{name:'Retry security overview'}).click();await page.getByText('This session',{exact:true}).waitFor();await page.getByText('Change password',{exact:true}).click();
   const passwordCard=page.getByRole('region',{name:'Change password',exact:true});
   const currentInput=passwordCard.getByLabel('Current password',{exact:true});
   assert.equal(await currentInput.getAttribute('type'),'password');
   await passwordCard.getByRole('button',{name:'Show password',exact:true}).first().click();
   assert.equal(await currentInput.getAttribute('type'),'text');
   assert.equal(await passwordCard.getByLabel('New password',{exact:true}).getAttribute('type'),'password');
   await passwordCard.getByRole('button',{name:'Hide password',exact:true}).click();
   assert.equal(await currentInput.getAttribute('type'),'password');
   await page.getByLabel('Current password',{exact:true}).fill('a long secure password!');page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'Personal profile',exact:true}).click();await page.getByRole('region',{name:'Change password',exact:true}).waitFor();await page.getByLabel('New password',{exact:true}).fill('a different secure password!');await page.getByLabel('Confirm new password',{exact:true}).fill('a mismatched secure password!');
   await page.getByRole('button',{name:'Change password & sign out',exact:true}).click();await page.getByRole('alert').filter({hasText:'New passwords do not match.'}).waitFor();assert.equal(passwordCalls,0);
   await passwordCard.getByLabel('Confirm new password',{exact:true}).fill('a different secure password!');
   await passwordCard.getByText('Your new passwords match.',{exact:true}).waitFor();
   await passwordCard.getByRole('button',{name:'Show password',exact:true}).first().click();
   await passwordCard.getByRole('button',{name:'Change password & sign out',exact:true}).click();
   await passwordCard.getByRole('alert').filter({hasText:'Current password is incorrect.'}).waitFor();
   assert.equal(passwordCalls,1);
   for(const label of ['Current password','New password','Confirm new password']){assert.equal(await passwordCard.getByLabel(label,{exact:true}).inputValue(),'');assert.equal(await passwordCard.getByLabel(label,{exact:true}).getAttribute('type'),'password');}

   await page.getByText('Change password',{exact:true}).click();await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.waitForTimeout(150);await page.screenshot({path:'.playwright/settings-security.png',fullPage:true});
  }
  if(settingsSection==='Notifications'){
   await page.getByRole('checkbox',{name:/New sign-ins/}).check();await page.getByRole('button',{name:'Save email preferences'}).click();await page.getByText('Email preferences saved.',{exact:true}).waitFor();assert.equal(preferences.sign_in,true);
  }
  if(settingsSection==='Appearance'){
   await page.getByRole('radio',{name:/Dark mode/}).check();assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');
   await page.getByRole('radio',{name:/Light mode/}).check();assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light');
   await page.getByRole('checkbox',{name:/Hide account balances/}).check();assert.equal(await page.evaluate(()=>localStorage.getItem('invemon-hide-balances:customer')),'true');await page.getByRole('checkbox',{name:/Hide account balances/}).uncheck();
  }
  if(settingsSection==='Data & privacy'){
   await page.getByText('Review account deletion',{exact:true}).click();await page.getByLabel('Confirm account email',{exact:true}).fill('wrong@example.com');assert.equal(await page.getByRole('button',{name:'Delete eligible account data'}).isDisabled(),true);
   await page.getByLabel('Confirm account email',{exact:true}).fill('test@example.com');await page.getByLabel('Confirm current password',{exact:true}).fill('not-a-real-password');page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Delete eligible account data'}).click();await page.getByRole('alert').filter({hasText:'records that must be retained'}).waitFor();assert.equal(await page.getByLabel('Confirm current password',{exact:true}).inputValue(),'');
  }
  for(const theme of ['light','dark'])for(const width of [1440,390,320]){
   await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${settingsSection} settings overflow at ${width} ${theme}`);
  }
 }
 await page.setViewportSize({width:1440,height:1000});
 for(const width of [390,320]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 page.once('dialog',d=>d.accept());
 await page.getByRole('complementary',{name:'Dashboard workspace navigation'}).getByRole('button',{name:'Overview',exact:true}).click();
 await page.getByRole('region',{name:'Portfolio summary'}).waitFor();
 await page.getByRole('region',{name:'Portfolio analytics'}).getByText('Recorded account value',{exact:true}).waitFor();
 for(const name of ['Withdraw','Invest','Swap','Sell'])assert.equal(await page.getByRole('button',{name,exact:true}).isDisabled(),false);
 await page.setViewportSize({width:1440,height:1000});
 for(const action of ['Invest','Swap','Sell']){
  await page.getByRole('region',{name:'Quick actions'}).getByRole('button',{name:action,exact:true}).click();
  await page.getByRole('heading',{name:'Buy, sell & swap crypto',exact:true}).waitFor();
  await page.getByRole('complementary',{name:'Dashboard workspace navigation'}).getByRole('button',{name:'Overview',exact:true}).click();
 }
 await page.getByRole('region',{name:'Quick actions'}).getByRole('button',{name:'Withdraw',exact:true}).click();
 await page.getByRole('heading',{name:'Saved destinations',exact:true}).waitFor();
 assert.equal(await page.locator('.withdrawal-page.admin-page').count(),0);
 await page.getByRole('link',{name:'Back to dashboard',exact:true}).click();
 await page.getByRole('region',{name:'Portfolio summary'}).waitFor();

 for(const theme of ['light','dark'])for(const width of [1440,390,320]){
  await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} overview overflows at ${width}`);
 }
 await page.getByRole('button',{name:'More dashboard sections'}).click();await page.getByRole('group',{name:'More dashboard sections'}).getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('heading',{name:'Account & security'}).waitFor();
 await page.getByRole('complementary',{name:'Dashboard workspace navigation'}).getByRole('button',{name:'Overview',exact:true}).click();
 await page.setViewportSize({width:1440,height:1000});
 const sidebar=page.getByRole('complementary',{name:'Dashboard workspace navigation'});
 await sidebar.getByRole('button',{name:'Markets',exact:true}).click();await page.getByRole('heading',{name:'Explore assets'}).waitFor();
 await page.getByLabel('Find an asset',{exact:true}).fill('Apple');await page.locator('.asset-directory strong').filter({hasText:/^AAPL$/}).waitFor();await page.getByRole('button',{name:'View AAPL market chart'}).click();await page.getByRole('button',{name:'Load market chart'}).click();await page.getByRole('button',{name:'Retry chart'}).waitFor();await page.getByRole('button',{name:'Close asset chart'}).click();assert.equal(await page.getByText('MSFT',{exact:true}).count(),0);
 await page.getByLabel('Find an asset',{exact:true}).fill('');await page.getByLabel('Asset class',{exact:true}).selectOption('Bond ETFs');await page.locator('.asset-directory strong').filter({hasText:/^BND$/}).waitFor();
 for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await page.setViewportSize({width:1440,height:1000});await sidebar.getByRole('button',{name:'Portfolio',exact:true}).click();await page.getByRole('heading',{name:'Holdings',exact:true}).waitFor();await page.waitForURL('**/#dashboard?section=portfolio');hasLedgerRecords=true;await page.getByRole('button',{name:'Refresh portfolio',exact:true}).click();await page.getByRole('cell',{name:'1,234,567,890.12345678',exact:true}).first().waitFor();await page.getByRole('cell',{name:'23.45',exact:true}).waitFor();await page.getByRole('cell',{name:'100',exact:true}).waitFor();await sidebar.getByRole('button',{name:'Overview',exact:true}).click();const cashCard=page.getByRole('region',{name:'Recorded cash balance'});await cashCard.getByText('$123.45',{exact:true}).waitFor();await cashCard.getByText('$23.45',{exact:true}).waitFor();await cashCard.getByText('$100.00',{exact:true}).waitFor();await sidebar.getByRole('button',{name:'Portfolio',exact:true}).click();for(const width of [390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}await page.setViewportSize({width:1440,height:1000});
 await sidebar.getByRole('button',{name:'Activity',exact:true}).click();await page.getByRole('heading',{name:'Transaction activity',exact:true}).waitFor();await page.getByText('123.45',{exact:true}).waitFor();for(const width of [390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}await page.setViewportSize({width:1440,height:1000});const exportEvent=page.waitForEvent('download');await page.getByRole('button',{name:'Export loaded transactions'}).click();assert.equal((await exportEvent).suggestedFilename(),'invemon-loaded-transactions.json');await page.waitForURL('**/#dashboard?section=activity');await page.reload();await page.getByRole('heading',{name:'Transaction activity',exact:true}).waitFor();await page.goBack();await page.getByRole('heading',{name:'Holdings',exact:true}).waitFor();hasLedgerRecords=false,passwordFails=true;await page.getByRole('button',{name:'Refresh portfolio',exact:true}).click();await page.getByRole('heading',{name:'No holdings recorded yet'}).waitFor();
 await page.setViewportSize({width:1440,height:1000});await sidebar.getByRole('button',{name:'Crypto',exact:true}).click();await page.getByRole('button',{name:'View Bitcoin details',exact:true}).waitFor();
 await page.getByRole('button',{name:'Add Bitcoin to watchlist'}).click();assert.equal(await page.getByRole('button',{name:'Remove Bitcoin from watchlist'}).count(),1);
 for(const width of [390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await page.setViewportSize({width:1440,height:1000});await sidebar.getByRole('button',{name:'Overview',exact:true}).click();
 await page.evaluate(()=>document.documentElement.dataset.theme='light');await page.waitForTimeout(300);await page.screenshot({path:'.playwright/customer-account.png',fullPage:true});
 await page.evaluate(()=>document.documentElement.dataset.theme='dark');await page.waitForTimeout(300);await page.screenshot({path:'.playwright/customer-account-dark.png',fullPage:true});
 balanceFails=true;await page.reload();await page.getByText('Balance unavailable — retrying automatically…',{exact:true}).waitFor();assert.equal(await page.getByText('$0.00',{exact:true}).count(),0);balanceFails=false;await page.getByRole('region',{name:'Recorded cash balance'}).getByText('$0.00',{exact:true}).first().waitFor();

 balanceMalformed=true;await page.reload();await page.getByText('Balance unavailable — retrying automatically…',{exact:true}).waitFor();assert.equal(await page.getByText('$0.00',{exact:true}).count(),0);balanceMalformed=false;await page.getByRole('region',{name:'Recorded cash balance'}).getByText('$0.00',{exact:true}).first().waitFor();
 // Audit every remaining workspace section through navigation and reload.
 for(const [id,label,heading] of [['yield','Yield & Income','Your income, in view'],['autoinvest','Auto-invest','Build a lasting habit'],['insights','Insights','The bigger picture']]){
  await sidebar.getByRole('button',{name:label,exact:true}).click();await page.getByRole('heading',{name:heading,exact:true}).waitFor();
  assert.equal(await page.locator('.planning-metrics .db-card').count(),4);assert.equal(await page.locator('.planning-panels .planning-panel').count(),3);
  if(id==='yield'){await page.getByRole('button',{name:'3M',exact:true}).click();await page.getByText('Income history · 3M',{exact:true}).waitFor();}
  if(id==='goals')assert.equal(await page.getByRole('button',{name:'Create goal · unavailable',exact:true}).isDisabled(),true);
  if(id==='autoinvest')assert.equal(await page.getByRole('button',{name:'New DCA plan · unavailable',exact:true}).isDisabled(),true);
  assert.equal(new URL(page.url()).hash,`#dashboard?section=${id}`);await page.reload();await page.getByRole('heading',{name:heading,exact:true}).waitFor();
  for(const theme of ['light','dark'])for(const width of [1440,320]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}await page.setViewportSize({width:1440,height:1000});
 }
 await page.goto(`${base}/`);await page.getByRole('button',{name:/Contact & support/}).click();await page.waitForURL('**/#support');
 assert.equal(await page.getByRole('dialog',{name:'Account services'}).count(),0);
 await page.goto(`${base}/#dashboard?section=portfolio`);const trading=page.getByRole('region',{name:'Internal crypto trading'});await trading.getByRole('heading',{name:'Buy, sell & swap crypto'}).waitFor();assert.equal(await trading.getByRole('button',{name:'Get internal quote',exact:true}).isDisabled(),true);
 for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await page.setViewportSize({width:1440,height:1000});
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:'Security',exact:true}).click();
 passwordFails=false;
 await page.getByLabel('Current password',{exact:true}).fill('previous secure password!');
 await page.getByLabel('New password',{exact:true}).fill('replacement secure password!');
 await page.getByLabel('Confirm new password',{exact:true}).fill('replacement secure password!');
 await page.getByRole('button',{name:'Change password & sign out',exact:true}).click();
 await page.getByRole('region',{name:'Change password',exact:true}).waitFor({state:'detached'});
 assert.equal(account,null);
 await page.goto(`${base}/#login`);await page.getByLabel('Email address',{exact:true}).waitFor();
 assert.equal(passwordCalls,2,'successful password update signs out to login');
 assert.deepEqual(errors,[]);console.log('PASS: server registration/profile, ignored browser money, no simulated holdings/actions, clean Settings and 320px layout. HTTP mocked.');
}finally{await browser.close();}
