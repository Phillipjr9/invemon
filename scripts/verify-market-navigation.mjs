import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/**',r=>{
  const url=new URL(r.request().url());
  if(url.pathname==='/api/account')return r.fulfill({json:{account:{serverUserId:'nav-regression',name:'Navigation Check',email:'nav@example.invalid',emailVerified:true}}});
  if(url.pathname==='/api/balances'&&url.searchParams.get('view')==='portfolio-summary')return r.fulfill({json:{holdings:[],asOf:new Date().toISOString(),currency:'USD',valueDecimals:8,supportedValueUnits:'0',totalValueUnits:'0',unvaluedAssets:[],pricingSource:'Test fixture',notice:'Test fixture.'}});
  if(url.pathname==='/api/balances'&&url.searchParams.has('view'))return r.fulfill({json:{entries:[],nextCursor:null,portfolios:[]}});
  if(url.pathname==='/api/balances')return r.fulfill({json:{balances:[]}});
  if(url.pathname==='/api/orders')return r.fulfill({json:{accounts:[],assets:[],executionEnabled:false,quoteEnabled:false}});
  if(url.pathname==='/api/communications')return r.fulfill({json:{notices:[],threads:[],messages:[],nextCursor:null}});
  if(url.pathname==='/api/activity')return r.fulfill({json:{entries:[],nextCursor:null,unreadCount:'0'}});
  if(url.pathname==='/api/inventory-trading')return r.fulfill({json:{enabled:false,pairs:[],trades:[],nextCursor:null}});
  return r.fulfill({json:{entries:[],nextCursor:null,unreadCount:0,notices:[],threads:[],portfolios:[]}});
 });
 await page.route('https://api.coinpaprika.com/**',r=>{const url=new URL(r.request().url());if(url.pathname.endsWith('/coins'))return r.fulfill({json:[{id:'btc-bitcoin',name:'Bitcoin',symbol:'BTC',rank:1,is_active:true,type:'coin'}]});if(url.pathname.includes('/historical'))return r.fulfill({json:[{timestamp:'2026-12-09T00:00:00Z',price:100},{timestamp:'2026-12-10T00:00:00Z',price:105}]});if(url.pathname.includes('/tickers')){const id=url.pathname.split('/').filter(Boolean).at(-1),ticker={id:'btc-bitcoin',name:'Bitcoin',symbol:'BTC',rank:1,quotes:{USD:{price:105,percent_change_24h:2,market_cap:1000,volume_24h:100}}};return r.fulfill({json:url.pathname.endsWith('/tickers')?[ticker]:{...ticker,id}});}return r.fulfill({json:[]});});
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#dashboard?section=markets`);
 await page.getByRole('region',{name:'Optional tag preferences'}).getByRole('button',{name:'Reject optional tags'}).click();
 const sidebar=page.getByRole('complementary',{name:'Dashboard workspace navigation'});
 const forex=page.getByRole('region',{name:'Forex pairs'});
 await forex.waitFor();
 assert.equal(await page.locator('.crypto-workspace').count(),0,'Markets must not duplicate the dedicated crypto page');
 assert.equal(await page.locator('.paper-workspace').count(),0,'Markets must not render practice trading');
 assert.ok(await forex.evaluate(el=>el.getBoundingClientRect().top<document.querySelector('.asset-directory')?.getBoundingClientRect().top),'Forex chart/list should precede stock and ETF listings');
 assert.equal(await forex.getByRole('region',{name:'Euro / US Dollar advanced price chart'}).count(),1,'Forex chart appears at top by default');
 await sidebar.getByRole('button',{name:'Crypto',exact:true}).click();
 await page.getByRole('region',{name:'Crypto research workspace'}).waitFor();
 assert.equal(await page.locator('.trade-workspace').count(),0,'Crypto exploration does not embed the trade form');
 await sidebar.getByRole('button',{name:'Trade crypto',exact:true}).click();
 await page.getByRole('heading',{name:'Trade crypto',exact:true}).waitFor();
 assert.equal(await page.locator('.trade-workspace').count(),1,'Trade crypto has its own page');
 assert.equal(await page.locator('.portfolio-workspace').count(),0,'Trade crypto is not nested in Portfolio');
 await sidebar.getByRole('button',{name:'Portfolio',exact:true}).click();
 await page.getByRole('region',{name:'Portfolio overview',exact:true}).waitFor();
 assert.equal(await page.locator('.trade-workspace').count(),0,'Portfolio has no embedded trade form');
 for(const theme of ['light','dark'])for(const width of [360,768,1440]){await page.setViewportSize({width,height:900});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px horizontal overflow`);}
 assert.deepEqual(errors,[]);
 console.log('PASS: Market/Forex, Crypto, Trade crypto, and Portfolio remain distinct; Markets omits crypto and practice trading; chart starts above other market listings; responsive light/dark layout. HTTP mocked.');
}finally{await browser.close();}
