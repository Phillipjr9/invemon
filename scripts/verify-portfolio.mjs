import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));let mode='partial';
 await page.route('**/api/**',r=>r.fulfill({json:{entries:[],nextCursor:null,unreadCount:0,notices:[],threads:[]}}));
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'portfolio-test',name:'Portfolio Owner',email:'portfolio@example.com',country:'United States',risk:'Balanced'}}}));
 await page.route('**/api/inventory-trading',r=>r.fulfill({json:{enabled:false,pairs:[],trades:[]}}));
 const holdings=[{asset:'USD:BANK',name:'US dollar balance',units:'12345',reservedUnits:'2345',unreservedUnits:'10000',decimals:2,priceUnits:'100000000',valueUnits:'12345000000',valuation:'recorded_usd',priceAsOf:null},{asset:'BTC:BITCOIN',name:'Bitcoin',units:'150000000',reservedUnits:'50000000',unreservedUnits:'100000000',decimals:8,priceUnits:'6000000000000',valueUnits:'9000000000000',valuation:'market_estimate',priceAsOf:new Date().toISOString()},{asset:'XYZ:OTHER',name:'XYZ',units:'900719925474099312345',reservedUnits:'0',unreservedUnits:'900719925474099312345',decimals:8,priceUnits:null,valueUnits:null,valuation:'unavailable',priceAsOf:null}];
 await page.route('**/api/balances**',r=>{
  const url=r.request().url();if(url.includes('view=portfolios'))return r.fulfill({json:{portfolios:[]}});if(url.includes('view=activity'))return r.fulfill({json:{entries:[],nextCursor:null}});
  if(!url.includes('view=portfolio-summary'))return r.fulfill({json:{balances:[]}});
  if(mode==='error')return r.fulfill({status:503,json:{error:'Portfolio service unavailable. Retry shortly.'}});
  return r.fulfill({json:{holdings:mode==='empty'?[]:mode==='complete'?holdings.slice(0,2):holdings,asOf:new Date().toISOString(),valueDecimals:8,currency:'USD',supportedValueUnits:mode==='empty'?'0':'9012345000000',totalValueUnits:mode==='partial'?null:mode==='empty'?'0':'9012345000000',unvaluedAssets:mode==='partial'?['XYZ:OTHER']:[],pricingSource:'CoinPaprika reference prices',notice:'Indicative estimates. Not an executable quote or investment return.'}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';await page.goto(`${base}/#dashboard?section=portfolio`);
 await page.getByText('Total value unavailable',{exact:true}).waitFor();await page.getByRole('cell',{name:'9,007,199,254,740.99312345',exact:true}).first().waitFor();await page.getByText('$90,123.45',{exact:true}).waitFor();
 await page.getByLabel('Find portfolio holding',{exact:true}).fill('BITCOIN');assert.equal(await page.locator('.portfolio-table-scroll tbody tr').count(),1);await page.getByRole('button',{name:'Details for BTC:BITCOIN',exact:true}).click();await page.getByRole('region',{name:'Holding details for BTC:BITCOIN'}).waitFor();await page.getByLabel('Find portfolio holding',{exact:true}).fill('');
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export portfolio snapshot',exact:true}).click();assert.equal((await download).suggestedFilename(),'invemon-portfolio-snapshot.json');
 await page.getByRole('button',{name:'Hide account values',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Export portfolio snapshot',exact:true}).isDisabled(),true);await page.getByText('Unhide balances to view your allocation.').waitFor();assert.equal(await page.getByRole('cell',{name:'9,007,199,254,740.99312345',exact:true}).count(),0);await page.getByRole('button',{name:'Show account values',exact:true}).click();
 mode='complete';await page.getByRole('button',{name:'Refresh portfolio',exact:true}).click();await page.getByText('Estimated portfolio value',{exact:true}).waitFor();assert.equal(await page.getByText('Total value unavailable',{exact:true}).count(),0);
 for(const theme of ['light','dark'])for(const width of [320,768,1440]){await page.setViewportSize({width,height:1000});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await page.setViewportSize({width:390,height:844});await page.reload();await page.getByRole('heading',{name:'Holdings',exact:true}).waitFor();
 assert.equal(await page.locator('.account-service-disclosure').getAttribute('open'),null);assert.equal(await page.locator('.account-service-links').isVisible(),false);
 await page.locator('.account-service-disclosure summary').click();await page.getByRole('button',{name:'Refresh availability',exact:true}).waitFor();await page.locator('.account-service-disclosure summary').click();
 assert.ok(await page.getByRole('region',{name:'Portfolio overview',exact:true}).evaluate(e=>e.getBoundingClientRect().top<350));
 assert.equal(await page.locator('.theme-toggle').isVisible(),false);
 assert.equal(await page.locator('.portfolio-table-scroll table').evaluate(e=>e.getBoundingClientRect().width<=innerWidth-32),true);
 assert.equal(await page.locator('.portfolio-table-scroll td[data-label="Reserved"]').first().evaluate(e=>getComputedStyle(e,'::before').content),'"Reserved"');
 for(const button of await page.locator('.db-top-actions .db-iconbtn').all())assert.ok(await button.evaluate(e=>e.getBoundingClientRect().height>=44));
 await page.locator('.account-footer-disclosure summary').click();await page.getByRole('button',{name:'Sign out',exact:true}).last().waitFor();
 mode='error';await page.getByRole('button',{name:'Refresh portfolio',exact:true}).click();await page.getByRole('alert').filter({hasText:'Portfolio service unavailable'}).waitFor();assert.equal(await page.getByText('$90,123.45',{exact:true}).count(),0);
 mode='empty';await page.getByRole('button',{name:'Retry portfolio',exact:true}).click();await page.getByRole('heading',{name:'No holdings recorded yet',exact:true}).waitFor();assert.deepEqual(errors,[]);
 console.log('PASS: exact holdings, partial/complete valuations, filtering/details/export, balance privacy, error vs empty and light/dark responsive portfolio (HTTP mocked).');
}finally{await browser.close();}
