import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyPaperTrade,formatPaperCash,formatPaperQuantity,PAPER_STARTING_CASH_CENTS,readPaperAccount,resetPaperAccount} from '../src/services/paper-trading';
function storage(){const values=new Map<string,string>();return{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},values};}
const asset={symbol:'AAPL',name:'Apple Inc.',kind:'stock' as const};
test('paper account starts with fictional cash and persists separately under its account key',()=>{
 const db=storage(),a=readPaperAccount(db,'account-a'),b=readPaperAccount(db,'account-b');assert.equal(a.cashCents,PAPER_STARTING_CASH_CENTS);assert.equal(b.cashCents,PAPER_STARTING_CASH_CENTS);assert.equal(a.trades.length,0);assert.deepEqual([...db.values.keys()],[]);assert.equal(formatPaperCash(a.cashCents),'$10,000.00');
});
test('paper buys and sells update only the simulated cash, positions, and activity',()=>{
 const db=storage();const bought=applyPaperTrade(db,'account-a',asset,'buy',2,100,new Date('2026-01-02T03:04:05.000Z'));assert.equal(bought.cashCents,980000);assert.equal(bought.positions['stock:AAPL'].quantityMicros,2_000_000);assert.equal(bought.trades.length,1);
 const sold=applyPaperTrade(db,'account-a',asset,'sell',.5,120,new Date('2026-01-02T04:04:05.000Z'));assert.equal(sold.cashCents,986000);assert.equal(sold.positions['stock:AAPL'].quantityMicros,1_500_000);assert.equal(sold.positions['stock:AAPL'].costBasisCents,15000);assert.equal(sold.trades.length,2);assert.equal(readPaperAccount(db,'account-a').cashCents,986000);assert.equal(readPaperAccount(db,'account-b').cashCents,PAPER_STARTING_CASH_CENTS);assert.equal(formatPaperQuantity(1_500_000),'1.5');
});
test('paper orders reject overspend, oversell, bad quantities and prices without saving',()=>{
 const db=storage();assert.throws(()=>applyPaperTrade(db,'a',asset,'buy',101,100),/Insufficient simulated cash/);assert.throws(()=>applyPaperTrade(db,'a',asset,'sell',1,100),/Insufficient simulated holdings/);assert.throws(()=>applyPaperTrade(db,'a',asset,'buy',0,100),/valid quantity/);assert.throws(()=>applyPaperTrade(db,'a',asset,'buy',1,0),/valid quantity/);assert.equal(readPaperAccount(db,'a').cashCents,PAPER_STARTING_CASH_CENTS);
});
test('forex paper orders keep simulated USD cash denominated correctly for USD-quoted and USD-base pairs',()=>{
 const db=storage(),usdJpy={symbol:'USD/JPY',name:'US Dollar / Japanese Yen',kind:'forex' as const},eurUsd={symbol:'EUR/USD',name:'Euro / US Dollar',kind:'forex' as const};
 const yenPair=applyPaperTrade(db,'fx',usdJpy,'buy',100,150);assert.equal(yenPair.cashCents,990000);assert.equal(yenPair.trades[0].notionalCents,10000);
 const dollarPair=applyPaperTrade(db,'fx',eurUsd,'buy',100,1.1);assert.equal(dollarPair.cashCents,979000);assert.equal(dollarPair.trades[0].notionalCents,11000);
});
test('paper account reset removes simulated positions and returns only virtual cash',()=>{
 const db=storage();applyPaperTrade(db,'a',asset,'buy',1,20);const fresh=resetPaperAccount(db,'a');assert.equal(fresh.cashCents,PAPER_STARTING_CASH_CENTS);assert.deepEqual(fresh.positions,{});assert.deepEqual(fresh.trades,[]);
});
