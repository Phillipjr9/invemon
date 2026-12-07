import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:1000}}),errors=[];page.on('pageerror',error=>errors.push(error.message));let registration;
 await page.addInitScript(()=>{
  window.addressImports=0;
  class MockAddressSearch extends HTMLElement{
   constructor(){super();this.input=document.createElement('input');this.input.setAttribute('aria-label','Street address input');this.input.addEventListener('input',()=>this.dispatchEvent(new Event('input')));const button=document.createElement('button');button.type='button';button.textContent='Choose test address';button.onclick=()=>{const event=new Event('gmp-select');event.placePrediction={toPlace:()=>({addressComponents:[['street_number','123'],['route','Test Street'],['locality','Newark'],['administrative_area_level_1','New Jersey'],['postal_code','07102'],['country','United States']].map(([type,longText])=>({types:[type],longText})),fetchFields:async()=>({})})};this.dispatchEvent(event);};this.append(this.input,button);}
   get value(){return this.input.value;} set value(value){this.input.value=value;}
  }
  customElements.define('mock-address-search',MockAddressSearch);
  window.google={maps:{importLibrary:async()=>{window.addressImports++;return {PlaceAutocompleteElement:MockAddressSearch};}}};
 });
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname,data=route.request().method()==='POST'?route.request().postDataJSON():{};
  if(path==='/api/account'){
   if(data.action==='register'){registration=data;return route.fulfill({status:400,json:{error:'Test registration captured'}});}
   if(data.action==='google-challenge')return route.fulfill({json:{clientId:'test.apps.googleusercontent.com',nonce:'test-nonce'}});
   return route.fulfill({json:{account:null,capabilities:{googleAuth:true}}});
  }
  return route.fulfill({json:{}});
 });
 await page.route('https://accounts.google.com/gsi/client',r=>r.fulfill({contentType:'application/javascript',body:"window.google.accounts={id:{initialize(){},renderButton(el){el.textContent='Sign-in loaded after Maps';}}};"}));
 const base=process.env.SERVER_TEST_BASE_URL||'http://localhost:5187';await page.goto(`${base}/#signup`);await page.getByRole('button',{name:'Reject optional tags'}).click();
 await page.getByRole('button',{name:'Choose test address'}).waitFor();
 assert.equal(await page.evaluate(()=>window.addressImports),1);
 assert.equal(await page.getByRole('button',{name:/Google address search/}).count(),0);
 assert.equal(await page.locator('.signup-address-grid .signup-address-search mock-address-search').count(),1);
 assert.equal(await page.locator('input[name=addressLine1]:not([type=hidden])').count(),0,'only one visible street field');
 await page.getByRole('button',{name:'Choose test address'}).click();
 await page.waitForFunction(()=>document.querySelector('mock-address-search')?.value==='123 Test Street');
 assert.equal(await page.getByLabel('City / town',{exact:true}).inputValue(),'Newark');assert.equal(await page.getByLabel('ZIP / postal code (if applicable)',{exact:true}).inputValue(),'07102');
 await page.getByLabel('Street address input',{exact:true}).fill('456 Edited Road');await page.getByLabel('Apartment, suite, etc. (optional)',{exact:true}).fill('Unit 3');
 await page.getByLabel('Full name',{exact:true}).fill('Address Customer');await page.getByLabel('Email address',{exact:true}).fill('address@example.invalid');await page.getByLabel('Password',{exact:true}).fill('long account password!');for(const box of await page.locator('.signup-legal input').all())await box.check();
 await page.getByRole('button',{name:'Create account',exact:true}).click();await page.getByRole('alert').filter({hasText:'Test registration captured'}).waitFor();assert.equal(registration.addressLine1,'456 Edited Road');assert.equal(registration.addressLine2,'Unit 3');assert.equal(registration.country,'United States');
 // Even if the widget does not emit an input event, form submission captures its current free text.
 await page.locator('mock-address-search').evaluate(element=>{element.value='789 Unselected Street';});
 await page.getByRole('button',{name:'Create account',exact:true}).click();await page.getByRole('alert').filter({hasText:'Test registration captured'}).waitFor();assert.equal(registration.addressLine1,'789 Unselected Street');
 await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await page.getByText('Sign-in loaded after Maps',{exact:true}).waitFor();
 for(const theme of ['light','dark'])for(const width of [320,390,1440]){await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}px signup overflow`);}
 await page.getByRole('button',{name:'Enter address manually'}).click();assert.equal(await page.getByLabel('Street address',{exact:true}).inputValue(),'789 Unselected Street');
 await page.reload();await page.getByRole('button',{name:'Choose test address'}).waitFor();await page.getByLabel('Street address input',{exact:true}).fill('123 Search Street');
 await page.locator('mock-address-search').evaluate(element=>element.dispatchEvent(new Event('gmp-error')));await page.getByRole('status').filter({hasText:'Continue entering your address manually'}).waitFor();assert.equal(await page.getByLabel('Street address',{exact:true}).inputValue(),'123 Search Street');
 await page.close();
 const fallback=await browser.newPage();await fallback.route('**/api/account',r=>r.fulfill({json:{account:null,capabilities:{googleAuth:false}}}));await fallback.route('https://maps.googleapis.com/**',r=>r.abort());await fallback.goto(`${base}/#signup`);await fallback.getByRole('status').filter({hasText:'Please enter your address manually'}).waitFor();await fallback.getByLabel('Street address',{exact:true}).fill('123 Manual Street');assert.equal(await fallback.getByLabel('Street address',{exact:true}).inputValue(),'123 Manual Street');
 await fallback.close();
 // A visitor who starts typing before Google loads keeps their text and can
 // deliberately switch back to the search widget once it becomes ready.
 const delayed=await browser.newPage();
 await delayed.addInitScript(()=>{
  class DelayedAddressSearch extends HTMLElement{
   constructor(){super();this.input=document.createElement('input');this.input.setAttribute('aria-label','Delayed address search');this.appendChild(this.input);}
   get value(){return this.input.value;} set value(v){this.input.value=v;}
  }
  customElements.define('delayed-address-search',DelayedAddressSearch);
  window.google={maps:{importLibrary:()=>new Promise(resolve=>{window.resolveDelayedPlaces=()=>resolve({PlaceAutocompleteElement:DelayedAddressSearch});})}};
 });
 await delayed.route('**/api/account',r=>r.fulfill({json:{account:null,capabilities:{googleAuth:false}}}));
 await delayed.goto(`${base}/#signup`);await delayed.getByRole('button',{name:'Reject optional tags'}).click();
 await delayed.getByLabel('Street address',{exact:true}).fill('123 Saved Street');await delayed.getByLabel('City / town',{exact:true}).fill('Newark');
 await delayed.evaluate(()=>window.resolveDelayedPlaces());
 await delayed.getByRole('button',{name:'Use address search'}).waitFor();assert.equal(await delayed.getByLabel('Street address',{exact:true}).inputValue(),'123 Saved Street');
 await delayed.getByRole('button',{name:'Use address search'}).click();assert.equal(await delayed.getByLabel('Delayed address search').inputValue(),'123 Saved Street');assert.equal(await delayed.getByLabel('City / town',{exact:true}).inputValue(),'Newark');
 await delayed.getByRole('button',{name:'Enter address manually'}).click();assert.equal(await delayed.getByLabel('Street address',{exact:true}).inputValue(),'123 Saved Street');await delayed.close();
 assert.deepEqual(errors,[]);console.log('PASS: inline Places address field, editable selection, delayed-load recovery, signup payload, Google sign-in after Maps, manual fallback and 320–1440px themes (Google/HTTP mocked).');
}finally{await browser.close();}
