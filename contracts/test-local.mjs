// Run with isolated development dependencies; see docs/IUSD_DEMO.md.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {BrowserProvider, ContractFactory, ZeroAddress} from 'ethers';
import {verifyDemoReceipt} from '../server/demo-token.mjs';
const load=createRequire(import.meta.url);
const solc=load('solc'),ganache=load('ganache');
const source=readFileSync(new URL('./InvemonDemo.sol',import.meta.url),'utf8');
const output=JSON.parse(solc.compile(JSON.stringify({
 language:'Solidity',sources:{'InvemonDemo.sol':{content:source}},
 settings:{evmVersion:'shanghai',outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}
}),{import:path=>({contents:readFileSync(load.resolve(path.replace('contracts@5.2.0','contracts')),'utf8')})}));
assert.deepEqual(output.errors?.filter(e=>e.severity==='error')??[],[]);
const artifact=output.contracts['InvemonDemo.sol'].InvemonDemo;
for(const chainId of [56,97]){
 const node=ganache.provider({chain:{chainId},logging:{quiet:true}});
 try{
  const provider=new BrowserProvider(node);
  const owner=await provider.getSigner(0),other=await provider.getSigner(1);
  const factory=new ContractFactory(artifact.abi,artifact.evm.bytecode.object,owner);
  if(chainId===56){await assert.rejects(factory.deploy());continue;}
  const token=await factory.deploy();
  await token.waitForDeployment();
  assert.equal(await token.totalSupply(),1000000000000000n);
  assert.equal(await token.decimals(),6n);
  assert.equal(await token.symbol(),'iUSD-DEMO');
  const requestId='0x'+'12'.repeat(16),recipient=other.address,units='12345678';
  await assert.rejects(token.connect(other).payout(requestId,recipient,units));
  await assert.rejects(token.payout(requestId,ZeroAddress,units));
  await assert.rejects(token.payout(requestId,recipient,0));
  const tx=await token.payout(requestId,recipient,units);
  await tx.wait();
  assert.equal(await token.balanceOf(recipient),BigInt(units));
  await assert.rejects(token.payout.staticCall(requestId,recipient,units));
  const read=(method,params=[])=>node.request({method,params});
  const expected={contract:await token.getAddress(),operator:owner.address,recipient,requestId,units};
  await assert.rejects(verifyDemoReceipt(tx.hash,expected,read));
  for(let i=0;i<11;i++)await read('evm_mine');
  assert.equal(await verifyDemoReceipt(tx.hash,expected,read),tx.hash);
  for(const bad of [{recipient:owner.address},{units:'1'},{requestId:'0x'+'34'.repeat(16)},{operator:recipient},{contract:recipient}]){
   await assert.rejects(verifyDemoReceipt(tx.hash,{...expected,...bad},read));
  }
  await assert.rejects(verifyDemoReceipt(tx.hash,expected,(m,p)=>m==='eth_chainId'?'0x38':read(m,p)));
 }finally{await node.disconnect();}
}
console.log('PASS: testnet-only deployment, supply, role, recipient, replay and receipt checks');
