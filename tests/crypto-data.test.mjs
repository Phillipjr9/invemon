import {test} from 'node:test';
import assert from 'node:assert/strict';

const originalFetch=globalThis.fetch;
const originalWindow=globalThis.window;

test('crypto browser state and ticker payload are bounded to ranked assets',async()=>{
 const urls=[];
 globalThis.window={setTimeout,clearTimeout};
 globalThis.fetch=async input=>{
  const url=new URL(String(input));urls.push(url);
  if(url.pathname.endsWith('/coins')){
   const coins=Array.from({length:5005},(_,i)=>({id:`coin-${i}`,name:`Coin ${i}`,symbol:`C${i}`,rank:5005-i,is_active:true,type:'coin'}));
   return new Response(JSON.stringify(coins),{status:200,headers:{'content-type':'application/json'}});
  }
  const tickers=Array.from({length:2005},(_,i)=>({id:`coin-${i}`,name:`Coin ${i}`,symbol:`C${i}`,rank:i+1,last_updated:'2026-12-11T00:00:00Z',quotes:{USD:{price:i+1,percent_change_24h:1,percent_change_7d:2,market_cap:100,volume_24h:10,ath_price:20}}}));
  return new Response(JSON.stringify(tickers),{status:200,headers:{'content-type':'application/json'}});
 };
 try{
  const {getCryptoCatalog,getCryptoMarkets}=await import('../src/services/crypto.ts?bounded-test');
  const catalog=await getCryptoCatalog();
  assert.equal(catalog.length,5000);
  assert.equal(catalog[0].rank,1,'catalog is retained in best-rank order');
  const markets=await getCryptoMarkets();
  assert.ok(urls.some(url=>url.pathname.endsWith('/tickers')&&url.searchParams.get('limit')==='2000'));
  assert.equal(markets.assets.length,2000);
  assert.equal(markets.quotes.size,2000);
 }finally{
  globalThis.fetch=originalFetch;
  if(originalWindow===undefined)delete globalThis.window;else globalThis.window=originalWindow;
 }
});
