import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
function query(text,values=[]){return{text,values,then(resolve,reject){return pg.query(text,values).then(r=>r.rows).then(resolve,reject);}};}
function sql(parts,...values){return query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);}
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://www.invenmon.com';process.env.NODE_ENV='production';process.env.TWELVE_DATA_API_KEY='server-only-test-key';
const {default:handler}=await import('../server/routes/market-quotes.mjs');const {sha}=await import('../server/core.mjs');
const token='a'.repeat(64),user='d70444b0-f89c-4692-bd76-b1d2b9fc7d01';await pg.query("INSERT INTO app_users(id,email,password_hash,profile) VALUES($1,'paper@example.com','unused','{}')",[user]);await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[sha(token),user]);
const originalFetch=globalThis.fetch;let responseBody={symbol:'AAPL',close:'193.42',timestamp:1796540400,is_market_open:true};let requests=[];globalThis.fetch=async(url,options)=>{requests.push({url:String(url),options});return new Response(JSON.stringify(responseBody),{status:200,headers:{'content-type':'application/json'}});};
after(async()=>{globalThis.fetch=originalFetch;delete process.env.TWELVE_DATA_API_KEY;await pg.close();});
async function call({symbol='AAPL',cookieValue=`__Host-invemon-session=${token}`,ip='paper-quote'}={}){let status=200,value,headers={};await handler({method:'GET',query:{symbol},headers:{cookie:cookieValue,'x-forwarded-for':ip}},{setHeader(k,v){headers[k.toLowerCase()]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});return{status,value,headers};}
test('market quote endpoint requires an authenticated session and allowlisted instruments',async()=>{
 assert.equal((await call({cookieValue:'',ip:'no-session'})).status,401);assert.equal((await call({symbol:'NOT-A-LISTED-ASSET',ip:'bad-symbol'})).status,400);assert.equal(requests.length,0);
});
test('equity reference quotes use server-only Twelve Data key and return validated data',async()=>{
 const result=await call({ip:'valid-quote'});assert.equal(result.status,200);assert.deepEqual(result.value,{symbol:'AAPL',price:193.42,observedAt:new Date(1796540400*1000).toISOString(),marketOpen:true,source:'Twelve Data',quoteType:'reference-only'});assert.match(requests[0].url,/api\.twelvedata\.com\/quote\?symbol=AAPL/);assert.equal(requests[0].options.headers.Authorization,'apikey server-only-test-key');assert.equal(JSON.stringify(result).includes('server-only-test-key'),false);
});
test('provider errors and malformed quotes fail closed without leaking provider payloads',async()=>{
 responseBody={symbol:'MSFT',close:'0',datetime:'bad',message:'private provider response'};const bad=await call({symbol:'MSFT',ip:'bad-provider'});assert.equal(bad.status,503);assert.equal(JSON.stringify(bad).includes('private provider response'),false);
 globalThis.fetch=async()=>new Response(JSON.stringify({message:'private upstream detail'}),{status:429});const throttled=await call({symbol:'NVDA',ip:'provider-throttle'});assert.equal(throttled.status,429);assert.equal(JSON.stringify(throttled).includes('private upstream detail'),false);
});
