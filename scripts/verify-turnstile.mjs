import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}}),requests=[];
 await page.addInitScript(()=>{window.google={accounts:{id:{initialize(options){window.testGoogleCallback=options.callback;},renderButton(el){const b=document.createElement('button');b.type='button';b.textContent='Mock Google';b.onclick=()=>window.testGoogleCallback({credential:'google-token'});el.appendChild(b);}}}};});
 await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js**',r=>r.fulfill({contentType:'application/javascript',body:`window.turnstile={render(el,opts){window.testTurnstileOpts=opts;const b=document.createElement('button');b.type='button';b.textContent='Complete mock verification';b.onclick=()=>opts.callback('mock-'+(++window.testCounter));el.appendChild(b);return 'widget';},reset(){window.testResets=(window.testResets||0)+1},remove(){}};window.testCounter=0;`}));
 await page.route('**/api/account',r=>{
  if(r.request().method()==='GET')return r.fulfill({json:{account:null,capabilities:{googleAuth:true,turnstile:{status:'enabled',siteKey:'test-site-key'}}}});
  const data=r.request().postDataJSON();requests.push(data);
  if(data.action==='login')return r.fulfill({json:data.code?{account:{name:'Test',email:'test@example.com',serverUserId:'test'}}:{mfaRequired:true}});
  if(data.action==='google-challenge')return r.fulfill({json:{clientId:'test.apps.googleusercontent.com',nonce:'nonce'}});
  if(data.action==='google-auth')return r.fulfill({json:{mfaRequired:true}});
  if(data.action==='register')return r.fulfill({json:{requiresVerification:true}});
  return r.fulfill({json:{ok:true}});
 });
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';
 await page.goto(`${base}/#login`);await page.getByRole('button',{name:'Reject optional tags'}).click();
 await page.getByRole('button',{name:'Complete mock verification'}).waitFor();
 const assertChallengePlacement=async()=>{
  const challenge=page.getByRole('button',{name:'Complete mock verification'}),google=page.getByRole('region',{name:'Google authentication'});
  assert.equal(await page.getByText('Bot verification is provided by Cloudflare and is required for sign-in and sign-up.',{exact:true}).count(),0);
  assert.equal(await google.evaluate((el)=>Boolean(el.compareDocumentPosition([...document.querySelectorAll('button')].find(button=>button.textContent==='Complete mock verification'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
  const [googleBox,challengeBox]=await Promise.all([google.boundingBox(),challenge.boundingBox()]);assert.ok(googleBox&&challengeBox&&challengeBox.y+1>=googleBox.y+googleBox.height,'verification must appear below Google authentication');
 };
 await assertChallengePlacement();
 await page.getByLabel('Email address',{exact:true}).fill('test@example.com');await page.getByLabel('Password',{exact:true}).fill('test password');
 await page.getByRole('button',{name:'Log in',exact:true}).click();await page.getByRole('alert').filter({hasText:'Complete the bot verification'}).waitFor();assert.equal(requests.length,0);
 await page.getByRole('button',{name:'Complete mock verification'}).click();await page.getByRole('button',{name:'Log in',exact:true}).click();await page.getByLabel('Authenticator or recovery code',{exact:true}).waitFor();assert.equal(requests.at(-1).turnstileToken,'mock-1');
 await page.getByLabel('Authenticator or recovery code',{exact:true}).fill('123456');await page.getByRole('button',{name:'Verify and sign in',exact:true}).click();await page.getByRole('alert').filter({hasText:'Complete the bot verification'}).waitFor();assert.equal(requests.length,1);
 await page.getByRole('button',{name:'Complete mock verification'}).click();await page.getByRole('button',{name:'Verify and sign in',exact:true}).click();await page.waitForFunction(()=>location.hash.includes('dashboard'));assert.equal(requests.at(-1).turnstileToken,'mock-2');assert.equal(requests.at(-1).code,'123456');
 await page.goto(`${base}/#login`);await page.getByRole('button',{name:'Complete mock verification'}).waitFor();await page.getByRole('button',{name:'Complete mock verification'}).click();await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Mock Google'}).waitFor();assert.equal(requests.at(-1).action,'google-challenge');assert.ok(requests.at(-1).turnstileToken.startsWith('mock-'));
 await page.goto(`${base}/#signup`);await page.getByRole('button',{name:'Complete mock verification'}).waitFor();assert.equal(await page.getByText('Internal crypto trades are not blockchain transfers.',{exact:false}).count(),0);for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:844});await assertChallengePlacement();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`Signup overflow at ${width}px`);}await page.setViewportSize({width:390,height:844});await page.getByLabel('Full name',{exact:true}).fill('Test User');await page.getByLabel('Email address',{exact:true}).fill('test@example.com');await page.getByLabel('Password',{exact:true}).fill('long password');for(const box of await page.locator('.signup-legal input[type=checkbox]').all())await box.check();await page.getByRole('button',{name:'Complete mock verification'}).click();await page.getByRole('button',{name:'Create account',exact:true}).click();await page.getByRole('heading',{name:'Check your inbox'}).waitFor();assert.equal(requests.at(-1).action,'register');assert.ok(requests.at(-1).turnstileToken.startsWith('mock-'));
 await page.getByRole('button',{name:'Resend verification email'}).click();await page.getByRole('alert').filter({hasText:'Complete the bot verification'}).waitFor();
 await page.getByRole('button',{name:'Complete mock verification'}).click();await page.getByRole('button',{name:'Resend verification email'}).click();await page.getByRole('status').filter({hasText:'verification link will arrive'}).waitFor();assert.equal(requests.at(-1).action,'request-verification-email');assert.equal(requests.at(-1).email,'test@example.com');assert.ok(requests.at(-1).turnstileToken.startsWith('mock-'));
 await page.reload();await page.getByRole('button',{name:'Complete mock verification'}).waitFor();
 for(const box of await page.locator('.signup-legal input[type=checkbox]').all())await box.check();
 const countBeforeGoogle=requests.length;await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('alert').filter({hasText:'Complete the bot verification'}).waitFor();assert.equal(requests.length,countBeforeGoogle);
 await page.getByRole('button',{name:'Complete mock verification'}).click();await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Mock Google'}).waitFor();assert.equal(requests.at(-1).action,'google-challenge');assert.ok(requests.at(-1).turnstileToken.startsWith('mock-'));
 await page.getByRole('button',{name:'Mock Google'}).click();await page.getByLabel('Google sign-in authenticator or recovery code').waitFor();assert.equal(requests.at(-1).action,'google-auth');assert.equal(requests.at(-1).mode,'signup');assert.equal(requests.at(-1).termsAccepted,true);
 console.log('PASS: Turnstile login, MFA, responsive email and Google signup, and verification placement (Cloudflare and API mocked).');
}finally{await browser.close();}
