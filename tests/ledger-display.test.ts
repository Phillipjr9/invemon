import {test} from 'node:test';
import assert from 'node:assert/strict';
import {displayAssetCode,formatLedgerUnits} from '../src/utils/ledger-display';
test('activity labels show asset symbols without ledger network qualifiers',()=>{
 assert.equal(displayAssetCode('USD:BANK'),'USD');
 assert.equal(displayAssetCode('ETH:ETHEREUM'),'ETH');
 assert.equal(displayAssetCode('BTC:BITCOIN'),'BTC');
 assert.equal(displayAssetCode('CP:eth-ethereum'),'ETH');
});

test('ledger display preserves precision above safe integer range',()=>{
 assert.equal(formatLedgerUnits('900719925474099312345',8),'9,007,199,254,740.99312345');
 assert.equal(formatLedgerUnits('1',30),'0.000000000000000000000000000001');
});
test('ledger display supports zero, negative and integer assets exactly',()=>{
 assert.equal(formatLedgerUnits('0',2),'0');assert.equal(formatLedgerUnits('-12345',2),'-123.45');assert.equal(formatLedgerUnits('1000',0),'1,000');
});
test('ledger display rejects exponents, fractional atomic units and unsupported precision',()=>{
 for(const value of ['1e10','1.2','abc'])assert.throws(()=>formatLedgerUnits(value,2));
 for(const precision of [-1,31,1.2])assert.throws(()=>formatLedgerUnits('1',precision));
});

test('balance responses fail closed before overview BigInt arithmetic',async()=>{
 const {isLedgerBalances}=await import('../src/utils/ledger-display');
 assert.equal(isLedgerBalances([]),true);
 assert.equal(isLedgerBalances([{asset:'USD:BANK',units:'900719925474099300',decimals:2,reservedUnits:'0',unreservedUnits:'900719925474099300'}]),true);
 for(const invalid of [null,{},[{asset:'USD:BANK',units:'not money',decimals:2}],[{asset:'USD:BANK',units:'1',decimals:99}],[{asset:'USD',units:'1',decimals:8}],[{asset:'USD:BANK',units:'1',decimals:2,reservedUnits:'bad'}]])assert.equal(isLedgerBalances(invalid),false);
});

test('USD overview combines recorded USD face values without treating other assets as cash',async()=>{
 const {summarizeUsdLedger,isUsdLedgerBalance}=await import('../src/utils/ledger-display');
 const balances=[{asset:'USD',units:'100000',reservedUnits:'0',unreservedUnits:'0',decimals:2},{asset:'USD:BANK',units:'12345',reservedUnits:'2345',unreservedUnits:'10000',decimals:2},{asset:'BTC:BITCOIN',units:'100',reservedUnits:'0',unreservedUnits:'100',decimals:8}];
 assert.deepEqual(summarizeUsdLedger(balances),{total:112345n,reserved:2345n,unreserved:10000n});
 assert.equal(isUsdLedgerBalance({asset:'USD',units:'1',decimals:8}),false);
 assert.deepEqual(summarizeUsdLedger([{asset:'USD',units:'1',decimals:2}]),{total:1n,reserved:undefined,unreserved:undefined});
 assert.deepEqual(summarizeUsdLedger([]),{total:0n,reserved:0n,unreserved:0n});
});
