import policyBundle from '../shared/legal-policies.json' with {type:'json'};
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage(),writes=[];let current=false,fail=false;
 await page.route('**/api/account',async r=>{
  if(r.request().method()==='GET')return r.fulfill({json:{account:null}});
  const input=r.request().postDataJSON();
  if(input.action==='accept-policies'){writes.push(input);if(fail)return r.fulfill({status:503,json:{error:'Unable to save acceptance'}});current=true;}
  return r.fulfill({json:{version:policyBundle.version,current,history:current?[{policy_version:policyBundle.version,accepted_at:'2026-11-27T12:00:00Z',source:'account'}]:[]}});
 });
 await page.goto(`${process.env.SERVER_TEST_BASE_URL||'http://localhost:5187'}/#policies`);
 await page.getByRole('region',{name:'Optional tag preferences'}).getByRole('button',{name:'Reject optional tags'}).click();
 const form=page.getByRole('form',{name:'Accept current account policies'});await form.waitFor();
 for(const checkbox of await form.getByRole('checkbox').all())assert.equal(await checkbox.isChecked(),false);
 assert.equal(await form.getByRole('link',{name:'Terms of Service',exact:true}).getAttribute('target'),'_blank');
 await form.getByRole('button',{name:'Accept displayed account policies'}).click();assert.equal(writes.length,0);
 for(const checkbox of await form.getByRole('checkbox').all())await checkbox.check();
 fail=true;await form.getByRole('button',{name:'Accept displayed account policies'}).click();await page.getByRole('alert').waitFor();assert.equal(await form.getByRole('checkbox').first().isChecked(),true);
 fail=false;await form.getByRole('button',{name:'Accept displayed account policies'}).click();await page.getByRole('status').filter({hasText:'Current policies accepted'}).waitFor();
 for(const key of ['termsAccepted','privacyAcknowledged','riskAcknowledged','adultConfirmed'])assert.equal(writes.at(-1)[key],true);
 await page.reload();await page.getByRole('status').filter({hasText:'Current policies accepted'}).waitFor();
 for(const theme of ['light','dark'])for(const width of [320,768,1440]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 console.log('PASS: explicit policy acceptance, unchecked choices, safe document links, failure/retry, persistence and responsive layout. HTTP mocked.');
}finally{await browser.close();}
