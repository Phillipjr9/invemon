import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'11111111-1111-4111-8111-111111111111',name:'Layout test',email:'test@example.invalid',adminRole:'super_admin',emailVerified:true,mfaEnabled:true}}}));
 await page.route('**/api/admin**',r=>{
  const view=new URL(r.request().url()).searchParams.get('view');
  return r.fulfill({json:view==='analytics'?{rows:[],days:30,timezone:'UTC',asOf:new Date().toISOString()}:view==='inventory'?{assets:[],inventories:[],pairs:[],events:[],tradingEnabled:false}:view==='orders'?{orders:[]}:view==='deposits'?{deposits:[]}:{requests:[],role:'super_admin'}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:3000'}/#admin`);
 await page.getByRole('heading',{name:'Your operations, at a glance.'}).waitFor();
 await page.getByText('Loaded withdrawals',{exact:true}).waitFor();
 await page.getByText('No activity yet',{exact:true}).first().waitFor();
 assert.equal(await page.getByText('No activity yet',{exact:true}).count(),3);
 const nav=page.getByRole('navigation',{name:'Administration',exact:true});
 for(const [name,heading] of [['Deposits','Deposit reconciliation monitor'],['Inventory & pricing','Crypto inventory & pricing'],['Bank instructions','US bank deposit instructions'],['Customers','Customer lookup'],['Withdrawals','Withdrawal reviews']]){
  await nav.getByRole('button',{name,exact:true}).click();await page.getByRole('heading',{name:heading,exact:true}).waitFor({state:'visible'});
 }
 await nav.getByRole('button',{name:'Overview',exact:true}).click();
 for(const theme of ['light','dark']){
  await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  for(const width of [360,768,1440]){
   await page.setViewportSize({width,height:1000});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px overflow`);
  }
 }
 assert.deepEqual(errors,[]);console.log('Admin layout: section navigation, honest empty overview, 360–1440px light/dark and runtime errors PASS');
}finally{await browser.close();}
