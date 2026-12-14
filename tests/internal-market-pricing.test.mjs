import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateInternalMarketQuote} from '../server/internal-market-pricing.mjs';
const now=Date.parse('2026-12-11T12:00:00Z');
const base={sourceUnits:'100000000',sourceDecimals:8,targetDecimals:8,sourcePriceUnits:'10000000000',targetPriceUnits:'5000000000',feeBps:25,now,sourceUpdatedAt:new Date(now-1000).toISOString(),targetUpdatedAt:new Date(now-2000).toISOString()};

test('calculates integer-only quote, fee, and total debit from fresh market references',()=>{
 const quote=calculateInternalMarketQuote(base);
 assert.deepEqual(quote,{source_units:'100000000',fee_units:'250000',total_debit_units:'100250000',target_units:'200000000',reference_price_scale:'100000000',source_price_units:'10000000000',target_price_units:'5000000000',source_price_as_of:new Date(now-1000).toISOString(),target_price_as_of:new Date(now-2000).toISOString()});
});
test('converts unequal asset precision and rounds target quantity down',()=>{
 const quote=calculateInternalMarketQuote({...base,sourceUnits:'1000000000000000000',sourceDecimals:18,targetDecimals:6,sourcePriceUnits:'30000000000',targetPriceUnits:'100000000',feeBps:0});
 assert.equal(quote.target_units,'300000000');
});
test('rejects stale, future-dated, malformed and zero market references',()=>{
 assert.throws(()=>calculateInternalMarketQuote({...base,sourceUpdatedAt:new Date(now-300001).toISOString()}),/stale/);
 assert.throws(()=>calculateInternalMarketQuote({...base,targetUpdatedAt:new Date(now+61000).toISOString()}),/stale/);
 assert.throws(()=>calculateInternalMarketQuote({...base,targetPriceUnits:'0'}),/positive/);
 assert.throws(()=>calculateInternalMarketQuote({...base,sourcePriceUnits:'1.2'}),/integer/);
});
test('rejects invalid fee and asset precision',()=>{
 assert.throws(()=>calculateInternalMarketQuote({...base,feeBps:1001}),/Fee/);
 assert.throws(()=>calculateInternalMarketQuote({...base,targetDecimals:31}),/precision/);
});
