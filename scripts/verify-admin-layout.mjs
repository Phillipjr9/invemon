import {selectAdminTool} from './admin-navigation-helpers.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 let requests=[];
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/account',r=>r.fulfill({json:{account:{serverUserId:'11111111-1111-4111-8111-111111111111',name:'Layout test',email:'test@example.invalid',adminRole:'super_admin',emailVerified:true,mfaEnabled:true}}}));
 await page.route('**/api/admin**',r=>{
  const view=new URL(r.request().url()).searchParams.get('view');
  return r.fulfill({json:view==='analytics'?{rows:[],days:30,timezone:'UTC',asOf:new Date().toISOString()}:view==='operations'?{asOf:new Date().toISOString(),counts:{pending_rewards:2,failed_email:3,unsettled_credits:0,pending_withdrawals:0},schema:{tables:[],columns:[],routines:[],triggers:[]},configuration:{}}:view==='promotions'?{settings:{signup_enabled:true,referral_enabled:true,signup_amount_cents:'100000',referral_amount_cents:'25000',revision:1},rewards:[],nextCursor:null,limit:100,notice:'Rewards require review.'}:view==='inventory'?{assets:[],inventories:[],pairs:[],events:[],tradingEnabled:false}:view==='orders'?{orders:[]}:view==='deposits'?{deposits:[]}:{requests,role:'super_admin'}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:3000'}/#admin`);
 await page.getByRole('region',{name:'Optional tag preferences'}).getByRole('button',{name:'Reject optional tags'}).click();
 await page.getByRole('heading',{name:'Your operations, at a glance.'}).waitFor();
 await page.getByText('Loaded withdrawals',{exact:true}).waitFor();
 const attention=page.getByRole('region',{name:'Needs attention'});await attention.getByRole('heading',{name:'Needs attention',exact:true}).waitFor();
 await attention.getByRole('button',{name:/Rewards awaiting review.*2/}).waitFor();await attention.getByRole('button',{name:/Failed email deliveries.*3/}).waitFor();
 await attention.getByRole('button',{name:/Rewards awaiting review.*2/}).click();await page.getByRole('heading',{name:'Promotional rewards',exact:true}).waitFor();
 await selectAdminTool(page,'Overview');await attention.getByRole('heading',{name:'Needs attention',exact:true}).waitFor();
 await page.getByText('No activity yet',{exact:true}).first().waitFor();
 assert.equal(await page.getByText('No activity yet',{exact:true}).count(),3);
 await page.getByText('No withdrawal requests to display',{exact:true}).waitFor();
 const nav=page.getByRole('navigation',{name:'Administration',exact:true});
 assert.equal(await nav.getByRole('button',{name:'Finance & Trading',exact:true}).getAttribute('aria-expanded'),'true');
 await nav.getByRole('button',{name:'Finance & Trading',exact:true}).click();assert.equal(await nav.getByRole('button',{name:'Deposits',exact:true,includeHidden:true}).isVisible(),false);
 await nav.getByRole('button',{name:'Finance & Trading',exact:true}).click();await nav.getByRole('button',{name:'Deposits',exact:true}).waitFor();
 assert.ok((await page.locator('.admin-sidebar').boundingBox()).width<300,'desktop uses a compact rail, not a tall header');
 const footer=page.getByRole('contentinfo',{name:'Administration footer',exact:true});await footer.getByRole('link',{name:'Help & support',exact:true}).waitFor();await footer.getByRole('link',{name:'Terms of Service',exact:true}).waitFor();
 for(const name of ['Overview & Alerts','Customers','Finance & Trading','Site & System'])await nav.getByRole('group',{name,exact:true}).waitFor();
 await page.getByLabel('Find administration tool',{exact:true}).fill('pricing');assert.equal(await nav.locator('.admin-group-items button').count(),1);await nav.getByRole('button',{name:'Inventory & pricing',exact:true}).waitFor();await page.getByLabel('Find administration tool',{exact:true}).fill('unmatched tool');await nav.getByRole('status').waitFor();await page.getByLabel('Find administration tool',{exact:true}).fill('');

 for(const [name,heading] of [['Deposits','Deposit reconciliation monitor'],['Inventory & pricing','Crypto inventory & pricing'],['Bank instructions','US bank deposit instructions'],['Customers','Customer lookup'],['Withdrawals','Withdrawal reviews']]){
  await selectAdminTool(page,name);await page.getByRole('heading',{name:heading,exact:true}).waitFor({state:'visible'});await footer.getByRole('link',{name:'Help & support',exact:true}).waitFor();if(name==='Deposits')await page.getByText('No production deposit requests match this search.',{exact:true}).waitFor();
 }
 await selectAdminTool(page,'Email delivery');
 await page.getByLabel('Confirm email batch password',{exact:true}).fill('draft-secret');
 page.once('dialog',d=>d.dismiss());await selectAdminTool(page,'Overview');await page.getByRole('heading',{name:'Email delivery',exact:true}).waitFor();
 page.once('dialog',d=>d.accept());await selectAdminTool(page,'Overview');

 for(const theme of ['light','dark']){
  await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  for(const width of [360,768,1440]){
   await page.setViewportSize({width,height:1000});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px overflow`);if(width===360)assert.equal(await page.getByRole('link',{name:'← Back to my account',exact:true}).isVisible(),true);
   if(width===1440||width===360)await page.screenshot({path:`.playwright/admin-console-${theme}-${width}.png`,fullPage:true});
  }
 }
 requests=[{id:'22222222-2222-4222-8222-222222222222',user_id:'customer',email:'queue@example.invalid',asset:'USD:BANK',units:'2500',decimals:2,state:'held',decision:'pending',revision:1,created_at:'2026-11-27T10:00:00Z'}];
 await page.setViewportSize({width:1440,height:1000});await page.getByRole('button',{name:'Refresh workspace',exact:true}).click();
 const recent=page.getByRole('region',{name:'Recent withdrawal requests',exact:true});
 await recent.getByRole('rowheader',{name:/queue@example.invalid/}).waitFor();
 await recent.getByRole('cell',{name:'25 USD:BANK',exact:true}).waitFor();
 await recent.getByRole('button',{name:'Open withdrawal queue'}).click();
 await page.getByRole('heading',{name:'Withdrawal reviews',exact:true}).waitFor();
 assert.deepEqual(errors,[]);console.log('Admin layout: section navigation, honest empty overview, 360–1440px light/dark and runtime errors PASS');
}finally{await browser.close();}
