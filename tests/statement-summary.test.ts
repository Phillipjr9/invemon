import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSummary,periodStart,MAX_PAGES} from '../src/utils/statement-summary.ts';

const entry=(id,daysAgo,changes)=>({id,created_at:new Date(Date.now()-daysAgo*86400000).toISOString(),reversal:false,changes});
const balances=[
 {asset:'USD',units:'100000',decimals:2},
 {asset:'BTC',units:'500000',decimals:8},
];

test('30-day summary derives opening from current balance minus in-period movement',()=>{
 const entries=[
  entry('a',1,[{asset:'USD',units:'2000',decimals:2}]),
  entry('b',10,[{asset:'USD',units:'-500',decimals:2}]),
  entry('c',45,[{asset:'USD',units:'-9999',decimals:2}]), // outside window
 ];
 const summary=buildSummary(balances,entries,'30d',false);
 const usd=summary.rows.find(r=>r.asset==='USD');
 assert.equal(usd.net,1500n);
 assert.equal(usd.closing,100000n);
 assert.equal(usd.opening,98500n);
 assert.deepEqual(summary.entries.map(e=>e.id),['b','a'],'entries are chronological and windowed');
 assert.equal(summary.incomplete,false);
});

test('all-activity summary over complete history starts from zero movement',()=>{
 const entries=[entry('a',1,[{asset:'USD',units:'2000',decimals:2}])];
 const summary=buildSummary(balances,entries,'all',false);
 const usd=summary.rows.find(r=>r.asset==='USD');
 assert.equal(usd.net,2000n);assert.equal(usd.opening,98000n);
 assert.equal(summary.incomplete,false);
});

test('truncated history marks opening balances unverified instead of guessing',()=>{
 const entries=[entry('a',1,[{asset:'USD',units:'2000',decimals:2}])];
 assert.equal(buildSummary(balances,entries,'all',true).incomplete,true);
 assert.equal(buildSummary(balances,entries,'90d',true).incomplete,true);
 assert.equal(buildSummary(balances,entries,'30d',true).incomplete,false,'recent windows remain complete because pages load backwards');
});

test('multiple assets and absent balances are handled and sorted',()=>{
 const entries=[
  entry('a',2,[{asset:'USD',units:'100',decimals:2},{asset:'ETH',units:'700',decimals:8}]),
 ];
 const summary=buildSummary(balances,entries,'all',false);
 assert.deepEqual(summary.rows.map(r=>r.asset),['BTC','ETH','USD']);
 const eth=summary.rows.find(r=>r.asset==='ETH');
 assert.equal(eth.closing,0n);assert.equal(eth.opening,-700n);
});

test('period start is a UTC day boundary and all-activity has none',()=>{
 assert.equal(periodStart('all'),null);
 const start=periodStart('30d');
 assert.equal(start.getUTCHours(),0);
 assert.equal(start.getUTCMinutes(),0);
 const days=(Date.now()-start.getTime())/86400000;
 assert.ok(days>=30&&days<31,'the window begins at the UTC boundary 30 days before now');
 assert.equal(MAX_PAGES*30,300);
});
