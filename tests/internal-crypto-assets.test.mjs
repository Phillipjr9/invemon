import {test,after} from 'node:test';
import assert from 'node:assert/strict';

const active=[
 {id:'btc-bitcoin',name:'Bitcoin',symbol:'BTC',is_active:true},
 {id:'new-token-alpha',name:'Alpha Token',symbol:'ALP',is_active:true},
 {id:'inactive-old',name:'Old Token',symbol:'OLD',is_active:false},
 {id:'invalid id',name:'Invalid',symbol:'BAD',is_active:true},
];
const priorFetch=globalThis.fetch;
globalThis.fetch=async url=>{assert.equal(String(url),'https://api.coinpaprika.com/v1/coins');return new Response(JSON.stringify(active),{status:200,headers:{'content-type':'application/json'}});};
const {cryptoCatalog,marketAssets,resolveMarketAsset,providerIdForAsset}=await import('../server/internal-crypto-assets.mjs');

test('registry includes the directory and flags inactive/malformed entries while using collision-safe canonical asset codes',async()=>{
 const rows=await cryptoCatalog();assert.equal(rows.length,3);
 assert.deepEqual(rows.map(r=>r.code),['CP:BTC-BITCOIN','CP:NEW-TOKEN-ALPHA','CP:INACTIVE-OLD']);assert.equal(rows[2].active,false);
 assert.equal(rows[1].decimals,18);assert.equal(providerIdForAsset(rows[1].code),'new-token-alpha');
 assert.equal(providerIdForAsset('CP:INVALID ID'),null);
});
test('existing explicitly registered ledger identity and precision are preserved',async()=>{
 const sql=async parts=>{
  const query=parts.join('?');
  if(query.includes('SELECT code,decimals FROM ledger_assets'))return[{code:'BTC:BITCOIN',decimals:8}];
  if(query.includes('SELECT code,decimals FROM ledger_assets`'))return[{code:'BTC:BITCOIN',decimals:8}];
  return[];
 };
 const assets=await marketAssets(sql);const btc=assets.find(row=>row.marketId==='btc-bitcoin');
 assert.equal(btc.code,'BTC:BITCOIN');assert.equal(btc.decimals,8);
 assert.equal(providerIdForAsset('BTC:BITCOIN'),'btc-bitcoin');
});
test('dynamic assets are registered only after selection from the verified directory',async()=>{
 const calls=[];
 const sql=async(parts,...values)=>{const text=parts.join('?');calls.push({text,values});if(text.includes('SELECT code,decimals FROM ledger_assets'))return[{code:values[0],decimals:18}];return[];};
 const resolved=await resolveMarketAsset(sql,'CP:NEW-TOKEN-ALPHA');
 assert.equal(resolved.code,'CP:NEW-TOKEN-ALPHA');assert.equal(resolved.decimals,18);assert.equal(resolved.marketId,'new-token-alpha');
 assert.ok(calls.some(call=>call.text.includes('INSERT INTO ledger_assets')));
 const inactive=await resolveMarketAsset(sql,'CP:INACTIVE-OLD');assert.equal(inactive.code,'CP:INACTIVE-OLD');assert.equal(inactive.active,false);
});
test('directory failure falls back to established ledger asset price IDs',async()=>{
 globalThis.fetch=async()=>{throw new Error('provider unavailable');};
 const {cryptoCatalog:cachedCatalog}=await import('../server/internal-crypto-assets.mjs?fallback');
 const rows=await cachedCatalog();assert.ok(rows.some(row=>row.marketId==='btc-bitcoin'));
});
test('oversized provider directory falls back instead of failing the orders API',async()=>{
 globalThis.fetch=async()=>new Response(JSON.stringify(Array.from({length:30001},(_,i)=>({id:`coin-${i}`,name:`Coin ${i}`,symbol:`C${i}`,is_active:true}))),{status:200});
 const {cryptoCatalog:catalog}=await import('../server/internal-crypto-assets.mjs?oversized');
 const rows=await catalog();assert.ok(rows.length>0);assert.ok(rows.some(row=>row.marketId==='btc-bitcoin'));assert.ok(!rows.some(row=>row.marketId==='coin-30000'));
});
after(()=>{globalThis.fetch=priorFetch;});
