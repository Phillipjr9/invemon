import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseMarketNews,readMarketNews} from '../server/market-news.mjs';
const now=Date.now(),date=new Date(now-60000).toUTCString();
const item=(title='Market headline',url='https://www.cnbc.com/2026/11/27/markets.html',at=date)=>`<item><title><![CDATA[${title}]]></title><link>${url}</link><pubDate>${at}</pubDate></item>`;
const feed=items=>`<rss><channel>${items}</channel></rss>`;
test('headlines contain publisher metadata, source links and real dates only',()=>{const r=parseMarketNews(feed(item('Markets &amp; rates')),now);assert.equal(r.articles[0].title,'Markets & rates');assert.equal(r.articles[0].publisher,'CNBC');assert.equal(r.articles[0].publishedAt,new Date(Date.parse(date)).toISOString());assert.equal(r.articles[0].description,undefined);});
test('reject malformed, oversized and entity-bearing XML',()=>{for(const xml of ['<broken','<!DOCTYPE rss [<!ENTITY e "bad">]><rss/>','x'.repeat(262145),'<rss/>'])assert.throws(()=>parseMarketNews(xml,now));});
test('drop offsite, credentialed, insecure, old, future and undated stories',()=>{for(const url of ['https://evil.example/news','javascript:alert(1)','http://www.cnbc.com/news','https://user@www.cnbc.com/news'])assert.throws(()=>parseMarketNews(feed(item('Bad',url)),now));for(const at of ['bad',new Date(now-8*86400000).toUTCString(),new Date(now+120000).toUTCString()])assert.throws(()=>parseMarketNews(feed(item('Bad',undefined,at)),now));});
test('deduplicate tracking URLs, sort newest first and bound to six headlines',()=>{const r=parseMarketNews(feed(item()+item('Duplicate','https://www.cnbc.com/2026/11/27/markets.html?tracking=1')+Array.from({length:9},(_,i)=>item('Story '+i,`https://www.cnbc.com/story-${i}`,new Date(now-i*1000).toUTCString())).join('')),now);assert.equal(r.articles.length,6);assert.equal(r.articles[0].title,'Story 0');assert.equal(new Set(r.articles.map(a=>a.url)).size,6);});
test('provider errors are unavailable, not invented headlines; bounded fetch and shared cache',async()=>{const original=globalThis.fetch;let calls=0;try{
 globalThis.fetch=async()=>{calls++;return new Response('outage',{status:503});};await assert.rejects(readMarketNews());
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,'https://www.cnbc.com/id/10000664/device/rss/rss.html');assert.equal(options.redirect,'error');assert.ok(options.signal);return new Response(feed(item()),{status:200});};
 const [a,b]=await Promise.all([readMarketNews(),readMarketNews()]);assert.deepEqual(a,b);await readMarketNews();assert.equal(calls,2);
 }finally{globalThis.fetch=original;}});
test('news endpoint is public read-only and never creates a customer session',async()=>{const {default:handler}=await import('../server/routes/news.mjs');let status,body;const headers={};const res={setHeader(k,v){headers[k]=v;},status(n){status=n;return this;},json(v){body=v;}};await handler({method:'POST',headers:{}},res);assert.equal(status,405);await handler({method:'GET',headers:{}},res);assert.equal(status,200);assert.equal(body.articles.length,1);assert.equal(headers['Set-Cookie'],undefined);});
