import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});let enabled=false,challengeCalls=0,authCalls=[];
 await page.addInitScript(()=>{window.google={accounts:{id:{initialize(options){window.googleTestCallback=options.callback;window.googleTestNonce=options.nonce;},renderButton(element){const button=document.createElement('button');button.type='button';button.textContent='Google account selection';button.onclick=()=>window.googleTestCallback({credential:'mock-google-credential'});element.appendChild(button);}}}};});
 await page.route('**/api/account',route=>{
  const data=route.request().method()==='POST'?route.request().postDataJSON():{};
  if(data.action==='google-challenge'){challengeCalls++;return route.fulfill({json:{clientId:'test.apps.googleusercontent.com',nonce:'mock-nonce'}});}
  if(data.action==='google-auth'){authCalls.push(data);return route.fulfill(data.code?{status:401,json:{error:'Invalid authenticator code. Try again.'}}:{json:{mfaRequired:true}});}
  return route.fulfill({json:{account:null,capabilities:{googleAuth:enabled}}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
 await page.goto(`${base}/#login`);await page.getByRole('region',{name:'Optional tag preferences'}).getByRole('button',{name:'Reject optional tags'}).click();await page.getByText('Google sign-in is not currently available. Use email and password.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Continue with Google',exact:true}).isDisabled(),true);
 enabled=true;await page.reload();await page.getByRole('button',{name:'Continue with Google',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Continue with Google',exact:true}).locator('svg[aria-hidden=true] path').count(),4);await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await page.getByRole('button',{name:'Google account selection'}).waitFor();assert.equal(await page.getByRole('button',{name:'Continue with Google',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Restart Google sign-in',exact:true}).count(),0);await page.getByRole('button',{name:'Google account selection'}).click();
 await page.getByLabel('Google sign-in authenticator or recovery code',{exact:true}).fill('123456');await page.getByRole('button',{name:'Verify and sign in',exact:true}).click();await page.getByRole('alert').filter({hasText:'Invalid authenticator code'}).waitFor();assert.equal(authCalls.length,2);assert.equal(authCalls[1].code,'123456');
 await page.goto(`${base}/#signup`);assert.equal(await page.getByRole('button',{name:'Continue with Google',exact:true}).locator('svg[aria-hidden=true] path').count(),4);await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await page.getByRole('alert').filter({hasText:'Review and accept all account-policy'}).waitFor();assert.equal(challengeCalls,1);
 await page.getByLabel('Full name',{exact:true}).fill('Google Customer');
 // Google signup needs neither a password nor a typed email; its identity
 // comes from the verified credential, never from these form fields.
 for(const box of await page.locator('.signup-legal input[type=checkbox]').all())await box.check();
 await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await page.getByRole('button',{name:'Google account selection'}).waitFor();assert.equal(await page.getByRole('button',{name:'Continue with Google',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Restart Google sign-in',exact:true}).count(),0);await page.getByRole('button',{name:'Google account selection'}).click();await page.getByLabel('Google sign-in authenticator or recovery code',{exact:true}).waitFor();
 const signup=authCalls.at(-1);assert.equal(signup.mode,'signup');assert.equal(signup.termsAccepted,true);assert.equal(signup.adultConfirmed,true);assert.equal(signup.password,undefined);assert.equal(signup.email,undefined);assert.equal(await page.evaluate(()=>window.googleTestNonce),'mock-nonce');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.goto(base);const text=await page.locator('body').innerText();assert.equal(/\bdemo\b/i.test(text),false);assert.equal(text.includes('payment@invemon.org'),false);assert.equal(text.includes('admin@invemon.org'),false);await page.getByRole('button',{name:'Explore the web platform'}).waitFor();
 console.log('PASS: Google signup consent, login MFA, failure retry, disabled configuration, nonce initialization, mobile layout and homepage wording/contact cleanup (HTTP/GIS mocked).');
}finally{await browser.close();}
