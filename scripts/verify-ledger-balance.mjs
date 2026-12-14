import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>localStorage.setItem('invemon-practice-v1:balance-test',JSON.stringify({cashCents:'10000000'})));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/account')return route.fulfill({json:{account:{serverUserId:'balance-test',name:'Balance Owner',email:'owner@example.invalid'}}});
  if(url.pathname==='/api/balances')return route.fulfill({json:url.searchParams.has('view')?{entries:[],nextCursor:null,portfolios:[]}:{balances:[{asset:'USD',units:'100000',reservedUnits:'0',unreservedUnits:'0',decimals:2},{asset:'USD:BANK',units:'12345',reservedUnits:'2345',unreservedUnits:'10000',decimals:2}]}});
  if(url.pathname==='/api/activity')return route.fulfill({json:{entries:[],nextCursor:null,unreadCount:'0'}});
  if(url.pathname==='/api/inventory-trading')return route.fulfill({json:{enabled:false,pairs:[],trades:[],nextCursor:null}});
  if(url.pathname==='/api/communications')return route.fulfill({json:{notices:[],threads:[],messages:[],nextCursor:null}});
  return route.fulfill({json:{}});
 });
 await page.route('https://api.coinpaprika.com/**',route=>route.abort());
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';await page.goto(`${base}/#dashboard`);
 const overview=page.getByRole('region',{name:'Recorded asset overview'});await overview.getByText('USD:BANK',{exact:true}).waitFor();await overview.getByText('123.45',{exact:true}).waitFor();assert.equal(await overview.locator('li').count(),2);
 await page.getByRole('region',{name:'Portfolio analytics'}).getByRole('button',{name:'Hide balances'}).click();assert.equal(await overview.getByText('123.45',{exact:true}).count(),0);assert.equal(await overview.getByText('••••••',{exact:true}).count(),2);await page.getByRole('region',{name:'Portfolio analytics'}).getByRole('button',{name:'Show balances'}).click();await overview.getByText('123.45',{exact:true}).waitFor();
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:900});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px overflow`);}
 await page.setViewportSize({width:390,height:900});assert.equal(await page.getByRole('link',{name:'Add money',exact:true}).isVisible(),true);
 await page.setViewportSize({width:1440,height:1000});assert.equal(await page.getByRole('link',{name:'Add money',exact:true}).isVisible(),false);
 const cash=page.getByRole('region',{name:'Recorded cash balance'});await cash.getByText('$1,123.45',{exact:true}).waitFor();await cash.getByText('$23.45',{exact:true}).waitFor();await cash.getByText('$100.00',{exact:true}).waitFor();
 assert.equal(await page.getByText('$100,000',{exact:true}).count(),0);assert.equal(await page.getByRole('region',{name:'Practice portfolio'}).count(),0);
 await page.getByRole('complementary',{name:'Dashboard workspace navigation'}).getByRole('button',{name:'Crypto',exact:true}).click();
 const cryptoBalances=page.getByRole('region',{name:'Recorded asset balances'});await cryptoBalances.getByRole('heading',{name:'Asset balances'}).waitFor();await cryptoBalances.locator('.usd-total').getByText('$1,123.45',{exact:true}).waitFor();await cryptoBalances.locator('.usd-balance-breakdown').getByText('$23.45',{exact:true}).waitFor();await cryptoBalances.locator('.usd-balance-breakdown').getByText('$100.00',{exact:true}).waitFor();
 assert.equal(await page.locator('.trade-workspace').count(),0,'crypto exploration has no embedded trade form');assert.deepEqual(errors,[]);
 console.log('PASS: recorded asset preview, balance privacy, responsive themes, combined USD overview and ledger-backed crypto controls (HTTP mocked).');
}finally{await browser.close();}
