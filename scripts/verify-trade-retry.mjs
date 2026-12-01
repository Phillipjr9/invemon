import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try {
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));let accepts=0;
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'trade-test',name:'Trader Test',email:'trade@example.invalid',plan:'Free',country:'United States',risk:'Balanced'}}}));
 await page.route('**/api/activity**',r=>r.fulfill({json:{entries:[],nextCursor:null,unreadCount:'0'}}));
 await page.route('**/api/balances**',r=>r.fulfill({json:{balances:[],entries:[],nextCursor:null}}));
 await page.route('**/api/inventory-trading**',r=>{
  if(r.request().method()==='POST'){
   const input=r.request().postDataJSON();
   if(input.action==='quote')return r.fulfill({status:201,json:{quote:{id:'quote-test',source_asset:'USD:BANK',target_asset:'USDC:BASE',source_units:'100',fee_units:'0',target_units:'1000000',source_decimals:2,target_decimals:6,expires_at:new Date(Date.now()+3500).toISOString()}}});
   assert.equal(input.quoteId,'quote-test');accepts++;
   if(accepts===1)return r.fulfill({status:503,json:{error:'Connection interrupted'}});
   return r.fulfill({json:{settled:true,externalTransfer:false,journalId:'original-journal'}});
  }
  return r.fulfill({json:{enabled:true,pairs:[{id:'pair-test',source_asset:'USD:BANK',target_asset:'USDC:BASE',fee_bps:0,source_decimals:2}],trades:[],nextCursor:null}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#dashboard?section=portfolio`);
 await page.getByLabel('Internal trading pair').selectOption('pair-test');await page.getByLabel('Source amount').fill('1.00');await page.getByRole('button',{name:'Get internal quote'}).click();
 await page.getByLabel('Password to confirm internal trade').fill('test password');await page.getByRole('button',{name:'Confirm internal trade',exact:true}).click();
 await page.getByText(/Check history before requesting another quote/).waitFor();
 await page.getByText(/Quote expired. If confirmation was uncertain/).waitFor({timeout:7000});
 await page.getByLabel('Password to confirm internal trade').fill('test password');
 const retry=page.getByRole('button',{name:'Retry same quote'});assert.equal(await retry.isEnabled(),true);await retry.click();
 await page.getByText('Internal crypto trade settled. No external transfer was sent.').waitFor();assert.equal(accepts,2);assert.deepEqual(errors,[]);
 console.log('PASS: after an uncertain response, an expired submitted quote can be retried with the same ID (HTTP mocked).');
} finally {await browser.close();}
