import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
function query(text,values=[]){return{text,values,then(resolve,reject){return pg.query(text,values).then(r=>r.rows).then(resolve,reject);}};}
function sql(parts,...values){return query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);}
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://www.invenmon.com';process.env.NODE_ENV='production';process.env.TWELVE_DATA_API_KEY='server-only-test-key';
const {default:handler}=await import('../server/routes/market-quotes.mjs');const {default:historyHandler}=await import('../server/routes/market-history.mjs');const {sha}=await import('../server/core.mjs');
const token='a'.repeat(64),user='d70444b0-f89c-4692-bd76-b1d2b9fc7d01';await pg.query("INSERT INTO app_users(id,email,password_hash,profile) VALUES($1,'paper@example.com','unused','{}')",[user]);await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[sha(token),user]);
const originalFetch=globalThis.fetch;let responseBody={symbol:'AAPL',close:'193.42',timestamp:1796540400,is_market_open:true};let requests=[];globalThis.fetch=async(url,options)=>{requests.push({url:String(url),options});return new Response(JSON.stringify(responseBody),{status:200,headers:{'content-type':'application/json'}});};
after(async()=>{globalThis.fetch=originalFetch;delete process.env.TWELVE_DATA_API_KEY;await pg.close();});
async function call({symbol='AAPL',type='equity',cookieValue=`__Host-invemon-session=${token}`,ip='paper-quote'}={}){let status=200,value,headers={};await handler({method:'GET',query:{symbol,type},headers:{cookie:cookieValue,'x-forwarded-for':ip}},{setHeader(k,v){headers[k.toLowerCase()]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});return{status,value,headers};}
async function callHistory({symbol='EUR/USD',type='forex',interval='1day',cookieValue=`__Host-invemon-session=${token}`,ip='paper-history'}={}){let status=200,value,headers={};await historyHandler({method:'GET',query:{symbol,type,interval},headers:{cookie:cookieValue,'x-forwarded-for':ip}},{setHeader(k,v){headers[k.toLowerCase()]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});return{status,value,headers};}
test('market quote endpoint requires an authenticated session and allowlisted instruments',async()=>{
 assert.equal((await call({cookieValue:'',ip:'no-session'})).status,401);assert.equal((await call({symbol:'NOT-A-LISTED-ASSET',ip:'bad-symbol'})).status,400);assert.equal(requests.length,0);
});
test('equity reference quotes use server-only Twelve Data key and return validated data',async()=>{
 const result=await call({ip:'valid-quote'});assert.equal(result.status,200);assert.deepEqual(result.value,{symbol:'AAPL',price:193.42,observedAt:new Date(1796540400*1000).toISOString(),marketOpen:true,source:'Twelve Data',quoteType:'reference-only',market:'equity'});assert.match(requests[0].url,/api\.twelvedata\.com\/quote\?symbol=AAPL/);assert.equal(requests[0].options.headers.Authorization,'apikey server-only-test-key');assert.equal(JSON.stringify(result).includes('server-only-test-key'),false);
});
test('crypto and forex reference quotes use Twelve Data with explicit supported-pair mapping',async()=>{
 responseBody={symbol:'BTC/USD',close:'68420.5',timestamp:1796540400,is_market_open:true};
 const crypto=await call({symbol:'BTC',type:'crypto',ip:'crypto-quote'});assert.equal(crypto.status,200);assert.equal(crypto.value.symbol,'BTC');assert.equal(crypto.value.market,'crypto');assert.equal(crypto.value.price,68420.5);assert.match(requests.at(-1).url,/symbol=BTC%2FUSD/);
 responseBody={symbol:'EUR/USD',close:'1.0823',timestamp:1796540400,is_market_open:true};
 const forex=await call({symbol:'EUR/USD',type:'forex',ip:'forex-quote'});assert.equal(forex.status,200);assert.equal(forex.value.symbol,'EUR/USD');assert.equal(forex.value.market,'forex');assert.equal(forex.value.price,1.0823);assert.match(requests.at(-1).url,/symbol=EUR%2FUSD/);
 const before=requests.length;assert.equal((await call({symbol:'XYZ',type:'crypto',ip:'unknown-crypto'})).status,400);assert.equal((await call({symbol:'ABC/XYZ',type:'forex',ip:'unknown-forex'})).status,400);assert.equal(requests.length,before);
});
test('historical endpoint serves validated crypto, forex and equity daily closes from Twelve Data',async()=>{
 responseBody={meta:{symbol:'EUR/USD'},values:[{datetime:'2026-11-20',open:'1.08',high:'1.09',low:'1.07',close:'1.0812',volume:'1200'},{datetime:'2026-11-19',open:'1.07',high:'1.08',low:'1.06',close:'1.0799',volume:'900'},{datetime:'invalid',open:'1',high:'1',low:'1',close:'1',volume:'0'}]};
 const result=await callHistory({ip:'history-forex'});assert.equal(result.status,200);assert.equal(result.value.source,'Twelve Data');assert.equal(result.value.quoteType,'historical-reference-only');assert.equal(result.value.points.length,2);assert.equal(result.value.points[0].close,1.0812);assert.equal(result.value.points[0].open,1.08);assert.equal(result.value.points[0].volume,1200);assert.match(requests.at(-1).url,/time_series\?symbol=EUR%2FUSD&interval=1day&outputsize=250/);
 responseBody={meta:{symbol:'BAD/PAIR'},values:[{datetime:'2026-11-20',open:'1',high:'1',low:'1',close:'1',volume:'1'}]};assert.equal((await callHistory({symbol:'EUR/USD',type:'forex',interval:'1week',ip:'history-invalid'})).status,503);
 assert.equal((await callHistory({symbol:'UNKNOWN',type:'crypto',ip:'history-unsupported'})).status,400);
});
test('provider errors and malformed quotes fail closed without leaking provider payloads',async()=>{
 responseBody={symbol:'MSFT',close:'0',datetime:'bad',message:'private provider response'};const bad=await call({symbol:'MSFT',ip:'bad-provider'});assert.equal(bad.status,503);assert.equal(JSON.stringify(bad).includes('private provider response'),false);
 globalThis.fetch=async()=>new Response(JSON.stringify({message:'private upstream detail'}),{status:429});const throttled=await call({symbol:'NVDA',ip:'provider-throttle'});assert.equal(throttled.status,429);assert.equal(JSON.stringify(throttled).includes('private upstream detail'),false);
});
