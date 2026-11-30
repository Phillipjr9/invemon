import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const user='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222',date='2026-11-27T10:00:00Z';
 await page.addInitScript(user=>localStorage.setItem(`invemon-hide-balances:${user}`,'true'),user);
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:user,email:'customer@example.invalid',name:'Customer'}}}));
 await page.route('**/api/funding**',r=>{const older=new URL(r.request().url()).searchParams.has('before');return r.fulfill({json:{environment:'production',configured:true,liveEnabled:false,nextCursor:older?null:first,requests:[{id:older?second:first,environment:'production',amount_usd:older?'456.78':'123.45',status:older?'waiting':'finished',provider_status:older?'failed':'finished',reconciliation_status:'unreconciled',credited:!older,created_at:date}]}});});
 await page.route('**/api/withdrawals**',r=>{const older=new URL(r.request().url()).searchParams.has('before');return r.fulfill({json:{submissionEnabled:false,destinationStorageEnabled:false,accounts:[{id:'cash',asset:'USD:BANK',available_units:'98765',reserved_units:'0',decimals:2}],destinations:[],nextCursor:older?null:first,requests:[{id:older?second:first,asset:'USD:BANK',units:older?'45678':'12345',decimals:2,state:'held',decision:'pending',label:'Test bank',masked:'ACH · …1234',created_at:date}]}});});
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
 await page.goto(base+'/#funding');await page.getByText('Credit recorded in account ledger').waitFor();assert.equal(await page.getByText('$123.45 USD',{exact:true}).count(),0);
 await page.getByRole('button',{name:'Load older deposits'}).click();await page.getByText(/Provider reported: Failed/).waitFor();assert.equal(await page.getByText('$456.78 USD',{exact:true}).count(),0);
 await page.goto(base+'/#withdrawals');await page.getByText('Pending review',{exact:true}).waitFor();assert.equal(await page.getByText(/987\.65/).count(),0);assert.equal(await page.getByText(/123\.45/).count(),0);
 await page.getByRole('button',{name:'Load older withdrawals'}).click();await page.getByText(second,{exact:false}).waitFor();assert.equal(await page.getByText(/456\.78/).count(),0);
 assert.deepEqual(errors,[]);console.log('PASS: customer deposit credit/provider status, older histories and browser-local amount masking. HTTP mocked.');
}finally{await browser.close();}
