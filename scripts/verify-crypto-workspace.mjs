import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'crypto-test',name:'Research test',email:'research@example.invalid',emailVerified:true}}}));
 await page.route('**/api/balances**',r=>r.fulfill({json:{balances:[],source:'ledger'}}));
 await page.route('**/api/activity**',r=>r.fulfill({json:{entries:[],nextCursor:null,unreadCount:'0'}}));
 await page.route('https://s3.tradingview.com/**',r=>r.abort());
 let failure=false,empty=false,historyCalls=0;
 const coins=[{id:'btc-bitcoin',name:'Bitcoin',symbol:'BTC',rank:1,is_active:true,type:'coin'},{id:'eth-ethereum',name:'Ethereum',symbol:'ETH',rank:2,is_active:true,type:'coin'}];
 await page.route('https://api.coinpaprika.com/**',r=>{
  const url=new URL(r.request().url());
  if(url.pathname.includes('historical')){
   historyCalls++;
   return r.fulfill(failure?{status:503,json:{error:'Test outage'}}:{json:empty?[]:[{timestamp:'2026-11-25T00:00:00Z',price:100},{timestamp:'2026-11-26T00:00:00Z',price:110},{timestamp:'2026-11-27T00:00:00Z',price:105}]});
  }
  return r.fulfill({json:url.pathname.endsWith('/coins')?coins:coins.map(c=>({...c,quotes:{USD:{price:105,percent_change_24h:5,market_cap:1000000,volume_24h:10000}}}))});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#dashboard?section=crypto`);
 const workspace=page.getByRole('region',{name:'Crypto research workspace'});
 const chart=workspace.getByRole('img',{name:/Price history for/});await chart.waitFor();
 assert.ok((await chart.boundingBox()).height>=390,'desktop chart should be at least 390px tall');
 assert.ok((await chart.boundingBox()).width>=800,'desktop chart should use workspace width');
 const slider=workspace.getByRole('slider',{name:'Explore price points'});await slider.focus();await page.keyboard.press('Home');assert.equal(await slider.inputValue(),'0');
 await workspace.getByText('View price history data',{exact:true}).click();await workspace.getByRole('cell',{name:'$100.00',exact:true}).waitFor();
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:1000});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px overflow`);
  const plotHeight=(await chart.boundingBox()).height;assert.ok(width<=390?plotHeight>=210&&plotHeight<=240:plotHeight>=210,'phone chart stays moderate and readable');
 }
 await page.screenshot({path:'.playwright/crypto-workspace-desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'.playwright/crypto-workspace-mobile.png',fullPage:true});
 await page.setViewportSize({width:1440,height:1000});
 await page.getByRole('button',{name:'View Ethereum details',exact:true}).click();await workspace.getByRole('heading',{name:'Ethereum',exact:true}).waitFor();await chart.waitFor();
 failure=true;await workspace.getByRole('button',{name:'1M',exact:true}).click();await workspace.getByText(/temporarily unavailable/).waitFor();assert.equal(await chart.count(),0);
 failure=false;await workspace.getByRole('button',{name:'Retry',exact:true}).click();await chart.waitFor();
 empty=true;await workspace.getByRole('button',{name:'1Y',exact:true}).click();await workspace.getByText('No price history is available for this asset.',{exact:true}).waitFor();
 assert.equal(await chart.count(),0);assert.ok(historyCalls>=4);
 const advanced=workspace.getByRole('region',{name:'ETH real market chart'});
 assert.equal(await advanced.locator('iframe').count(),0,'external chart requires consent');
 await advanced.getByRole('button',{name:'Expand chart',exact:true}).click();assert.equal(await advanced.getByRole('button',{name:'Standard size',exact:true}).getAttribute('aria-pressed'),'true');
 assert.deepEqual(errors,[]);console.log('PASS: crypto chart-first workspace, large responsive real-data charts, keyboard exploration, data table, selection, history retry/empty states and third-party consent. HTTP mocked.');
}finally{await browser.close();}
