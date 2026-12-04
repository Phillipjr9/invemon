import {test,after} from 'node:test';
import assert from 'node:assert/strict';
const originalWindow=globalThis.window,originalDocument=globalThis.document;
const store=new Map();let storageBlocked=false;const appended=[];
const localStorage={getItem(key){if(storageBlocked)throw Error('blocked');return store.get(key)??null;},setItem(key,value){if(storageBlocked)throw Error('blocked');store.set(key,value);}};
const location={search:'',hash:'#dashboard'};
globalThis.window={localStorage,location};
globalThis.document={getElementById(id){return appended.find(s=>s.id===id)||null;},createElement(name){assert.equal(name,'script');return {addEventListener(event,callback){this[event]=callback;},remove(){const i=appended.indexOf(this);if(i>=0)appended.splice(i,1);}};},head:{appendChild(element){appended.push(element);}}};
after(()=>{globalThis.window=originalWindow;globalThis.document=originalDocument;});
const tags=await import('../src/services/optional-tags.ts');
test('optional container fails closed before consent and on blocked storage',()=>{
 assert.equal(tags.readOptionalTagChoice(),null);assert.equal(tags.loadOptionalTags(),false);assert.equal(appended.length,0);
 store.set(tags.OPTIONAL_TAG_CHOICE_KEY,'unexpected');assert.equal(tags.readOptionalTagChoice(),null);assert.equal(tags.loadOptionalTags(),false);
 assert.equal(tags.saveOptionalTagChoice('rejected'),true);assert.equal(tags.loadOptionalTags(),false);assert.equal(appended.length,0);
 storageBlocked=true;assert.equal(tags.saveOptionalTagChoice('allowed'),false);assert.equal(tags.readOptionalTagChoice(),null);assert.equal(tags.loadOptionalTags(),false);assert.equal(appended.length,0);storageBlocked=false;
});
test('opted-in visitors do not load tags while common secret parameters remain in the URL',()=>{
 assert.equal(tags.saveOptionalTagChoice('allowed'),true);
 for(const value of ['#verify?token=secret','#reset?access_token=secret','#login?code=secret']){
  location.hash=value;assert.equal(tags.hasSensitiveLocation(),true);assert.equal(tags.loadOptionalTags(),false);
 }
 location.hash='#admin';location.search='?session=secret';assert.equal(tags.loadOptionalTags(),false);
 assert.equal(appended.length,0);
});
test('after consent and sanitized URL, one standard GTM container is started',()=>{
 location.search='';location.hash='#verify';assert.equal(tags.loadOptionalTags(),true);assert.equal(tags.loadOptionalTags(),true);
 assert.equal(appended.length,1);assert.equal(appended[0].id,'invemon-gtm-container');assert.equal(appended[0].async,true);
 assert.equal(appended[0].src,'https://www.googletagmanager.com/gtm.js?id=GTM-TBGP24RM');
 assert.equal(window.dataLayer.length,2);assert.equal(window.dataLayer[0][0],'js');assert.ok(window.dataLayer[0][1] instanceof Date);
 assert.equal(window.dataLayer[1].event,'gtm.js');assert.equal(typeof window.dataLayer[1]['gtm.start'],'number');
 assert.equal(tags.optionalTagsStarted(),true);
 assert.equal(tags.saveOptionalTagChoice('rejected'),true);assert.equal(tags.loadOptionalTags(),false);assert.equal(tags.optionalTagsStarted(),true,'UI must reload after withdrawal even if the tag removes its script element');
});
test('no static document loads a tag container before consent',async()=>{
 // Consent is enforced in the SPA loader; a hard-coded script tag or inline
 // gtag call in the served HTML would bypass it entirely.
 const {readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 assert.doesNotMatch(html,/googletagmanager|google-analytics|gtag\(|AW-\d|G-[A-Z0-9]{6,}/i,'index.html must not load tracking before consent');
 for(const file of ['public/robots.txt','public/sitemap.xml']){
  const text=readFileSync(new URL(`../${file}`,import.meta.url),'utf8');
  assert.doesNotMatch(text,/invenmon/i,`${file} must use the canonical invemon.com domain`);
 }
});
