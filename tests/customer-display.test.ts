import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fundingStatus} from '../src/utils/funding-status';
import {readWithdrawalAttempt,saveWithdrawalAttempt,clearWithdrawalAttempt} from '../src/utils/withdrawal-draft';
test('deposit labels distinguish ledger credit, provider reports and unresolved reconciliation',()=>{
 const base={status:'waiting',provider_status:null,reconciliation_status:'unreconciled',credited:false};
 assert.equal(fundingStatus({...base,status:'finished',credited:true}).label,'Credit recorded in account ledger');
 assert.equal(fundingStatus({...base,status:'finished'}).label,'Credit record requires reconciliation');
 assert.equal(fundingStatus({...base,provider_status:'failed'}).provider,'Failed');
 assert.equal(fundingStatus({...base,provider_status:'finished'}).label,'Provider reported completion · credit not recorded');
 assert.equal(fundingStatus({...base,reconciliation_status:'pending_provider_refetch'}).label,'Requires reconciliation');
 assert.equal(fundingStatus({...base,provider_status:'<unsafe>'}).provider,'Other update');
});
test('uncertain withdrawal attempt is scoped to user and stores no credentials',()=>{
 const store=new Map<string,string>();
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k)}});
 const v={requestKey:'00000000-0000-4000-8000-000000000001',destination:'00000000-0000-4000-8000-000000000002',amount:'12.34'};
 assert.equal(saveWithdrawalAttempt('user-a',v),true);assert.deepEqual(readWithdrawalAttempt('user-a'),v);assert.equal(readWithdrawalAttempt('user-b'),null);
 assert.ok(!JSON.stringify([...store.values()]).includes('password'));clearWithdrawalAttempt('user-a');assert.equal(readWithdrawalAttempt('user-a'),null);
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{setItem(){throw new Error('disabled');},getItem(){throw new Error('disabled');}}});
 assert.equal(saveWithdrawalAttempt('user-a',v),false);assert.equal(readWithdrawalAttempt('user-a'),null);
});
