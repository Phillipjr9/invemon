import test from 'node:test';
import assert from 'node:assert/strict';
import {formatUsdCents,formatUsdUnits8,parsePlanningItems,parseUsdCents,projectSavings} from '../src/utils/wealth-planning.ts';

test('planning USD input is exact and bounded',()=>{
 assert.equal(parseUsdCents('1234.5'),'123450');
 assert.equal(parseUsdCents('0'),'0');
 for(const value of ['-1','1e4','01','1.234',''])assert.throws(()=>parseUsdCents(value));
 assert.throws(()=>parseUsdCents('10000000.00'));
});
test('planning formatters preserve signs and convert eight-decimal units',()=>{
 assert.equal(formatUsdCents('-1005'),'-$10.05');
 assert.equal(formatUsdUnits8('1234567890'),'$12.35');
 assert.equal(formatUsdUnits8(null),'Unavailable');
});
test('browser planning data is parsed defensively and capped',()=>{
 assert.deepEqual(parsePlanningItems('{oops'),[]);
 assert.deepEqual(parsePlanningItems(JSON.stringify([{id:'1',name:'  ',kind:'asset',valueCents:'12',updatedAt:new Date().toISOString()}])),[]);
 const rows=Array.from({length:105},(_,i)=>({id:String(i),name:`Entry ${i}`,kind:'asset',valueCents:'12',updatedAt:new Date().toISOString()}));
 assert.equal(parsePlanningItems(JSON.stringify(rows)).length,100);
});
test('savings calculator applies user-entered assumption and rejects invalid ranges',()=>{
 assert.equal(projectSavings('10000','1000',12,0),'22000');
 assert.equal(projectSavings('10000','1000',12,20)!==null,true);
 assert.equal(projectSavings('10000','1000',361,2),null);
 assert.equal(projectSavings('10000','1000',12,21),null);
});
