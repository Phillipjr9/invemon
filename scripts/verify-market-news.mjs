import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));let fail=true;
 await page.route('**/api/**',r=>r.fulfill({json:{members:[],account:null}}));
 await page.route('https://upload.wikimedia.org/**',r=>r.abort());
 await page.route('**/api/news',r=>r.fulfill(fail?{status:503,json:{error:'Source offline'}}:{json:{articles:[{title:'Test market headline <script>plain text</script>',url:'https://www.cnbc.com/2026/11/27/test-news.html',publisher:'CNBC',publishedAt:new Date().toISOString()}],fetchedAt:new Date().toISOString(),notice:'Publisher headlines, not investment advice.'}}));
 await page.goto(process.env.SERVER_TEST_BASE_URL||'http://localhost:5187');const section=page.getByRole('region',{name:'Latest market news.'});await section.getByText('Market headlines are temporarily unavailable.',{exact:true}).waitFor();assert.equal(await section.locator('article').count(),0);
 fail=false;await section.getByRole('button',{name:'Retry market news',exact:false}).click();await section.getByRole('heading',{name:'Test market headline <script>plain text</script>'}).waitFor();assert.equal(await section.locator('script').count(),0);assert.equal(await section.locator('h3 a').getAttribute('href'),'https://www.cnbc.com/2026/11/27/test-news.html');assert.equal(await section.locator('h3 a').getAttribute('rel'),'noopener noreferrer');
 for(const theme of ['light','dark'])for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:844});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 assert.deepEqual(errors,[]);console.log('PASS: market news unavailable/retry, source/date links, plain text and responsive light/dark homepage (HTTP mocked).');
}finally{await browser.close();}
