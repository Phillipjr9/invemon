import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const context=await browser.newContext(), requests=[];
 await context.route('**/www.googletagmanager.com/**',route=>{requests.push(route.request().url());return route.fulfill({status:200,contentType:'text/javascript',body:'window.__mockGtmLoaded = true;'});});
 await context.route('**/api/**',route=>route.fulfill({json:{account:null}}));
 const page=await context.newPage();
 await page.goto(`${base}/#login`);
 const panel=page.getByRole('region',{name:'Optional tag preferences'});
 await panel.waitFor();assert.equal(requests.length,0);
 await panel.getByRole('button',{name:'Reject optional tags'}).click();await page.reload();
 assert.equal(requests.length,0);assert.equal(await panel.count(),0);
 await page.getByRole('button',{name:'Privacy choices'}).click();
 await panel.getByRole('button',{name:'Allow optional tags'}).click();
 await page.waitForFunction(()=>window.__mockGtmLoaded===true);assert.equal(requests.length,1);assert.equal(new URL(requests[0]).searchParams.get('id'),'GTM-WT6SZDWL');
 await page.evaluate(()=>{window.location.hash='admin';});await page.waitForURL('**/#admin');assert.equal(requests.length,1);
 const other=await context.newPage();await other.goto(`${base}/#privacy`);await other.waitForFunction(()=>window.__mockGtmLoaded===true);
 const reloaded=page.waitForEvent('load');await other.getByRole('button',{name:'Privacy choices'}).click();await other.getByRole('button',{name:'Reject optional tags'}).click();await reloaded;
 assert.equal(await page.evaluate(()=>localStorage.getItem('invemon-optional-tags-v1')),'rejected');
 assert.equal(await page.evaluate(()=>!!document.getElementById('invemon-gtm-container')),false);
 await page.getByRole('button',{name:'Privacy choices'}).click();
 for(const width of [320,768,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await context.close();
 const authContext=await browser.newContext();let secretRequests=0;
 await authContext.addInitScript(()=>localStorage.setItem('invemon-optional-tags-v1','allowed'));
 await authContext.route('**/api/**',route=>route.fulfill({json:{account:null}}));
 await authContext.route('**/www.googletagmanager.com/**',async route=>{secretRequests++;assert.equal(new URL(route.request().url()).searchParams.get('id'),'GTM-WT6SZDWL');assert.equal(new URL(route.request().frame().url()).hash,'#reset');return route.fulfill({status:200,contentType:'text/javascript',body:''});});
 const authPage=await authContext.newPage();await authPage.goto(`${base}/#reset?token=example-secret`);
 await authPage.waitForFunction(()=>location.hash==='#reset');await authPage.waitForFunction(()=>!!document.getElementById('invemon-gtm-container'));
 assert.equal(secretRequests,1);await authContext.close();
 console.log('PASS: default reject, consent, persistence, all-page navigation, cross-tab withdrawal, responsive layout and sanitized reset link; GTM and API mocked.');
}finally{await browser.close();}
