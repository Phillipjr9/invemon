import {getAddress, Interface, ZeroAddress} from 'ethers';
import {HttpError} from './core.mjs';

export const demoAsset='IUSD-DEMO:BSC-TESTNET';
const events=new Interface([
 'event Transfer(address indexed from,address indexed to,uint256 units)',
 'event DemoPayout(bytes16 indexed requestId,address indexed recipient,uint256 units)'
]);
function address(value){
 try{return getAddress(value);}catch{return null;}
}
export function demoConfig(){
 const contract=address(process.env.IUSD_DEMO_CONTRACT),operator=address(process.env.IUSD_DEMO_OPERATOR);
 if(process.env.IUSD_DEMO_ENABLED!=='true'||!contract||!operator||[contract,operator].includes(ZeroAddress)||operator===contract)
  throw new HttpError(503,'Testnet payouts are not configured.');
 return {contract,operator};
}
export function demoRecipient(value){
 const {contract,operator}=demoConfig();
 const recipient=address(value);
 if(!/^0x[\da-f]{40}$/i.test(value)||!recipient||[ZeroAddress,contract,operator].includes(recipient))
  throw new HttpError(400,'Enter a valid receiving address on BSC Testnet.');
 return recipient;
}
export function demoInstructions(id,recipient,units){
 return {...demoConfig(),requestId:'0x'+id.replaceAll('-',''),recipient:demoRecipient(recipient),units};
}

async function rpc(method,params=[]){
 const response=await fetch('https://bsc-testnet-dataseed.bnbchain.org',{
  method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(6000),
  body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})
 });
 if(!response.ok)throw new Error('Network unavailable');
 const data=await response.json();
 if(data.error||data.id!==1)throw new Error('RPC unavailable');
 return data.result;
}
export async function verifyDemoReceipt(hash,expected,read=rpc){
 if(!/^0x[\da-f]{64}$/i.test(hash))throw new HttpError(400,'Enter the BSC Testnet transaction hash.');
 hash=hash.toLowerCase();
 const {contract,operator,recipient,units,requestId}=expected;
 try{
  const [chain,receipt,tip]=await Promise.all([read('eth_chainId'),read('eth_getTransactionReceipt',[hash]),read('eth_blockNumber')]);
  if(chain!=='0x61'||!receipt||receipt.status!=='0x1'||receipt.transactionHash?.toLowerCase()!==hash||
    address(receipt.from)!==operator||address(receipt.to)!==contract||!receipt.blockNumber||
    BigInt(tip)<BigInt(receipt.blockNumber)+11n)throw new Error();
  const block=await read('eth_getBlockByNumber',[receipt.blockNumber,false]);
  if(!block?.hash||block.hash!==receipt.blockHash)throw new Error();
  const logs=receipt.logs.filter(log=>!log.removed&&address(log.address)===contract).map(log=>events.parseLog(log));
  const [transfer,payout]=logs;
  if(logs.length!==2||transfer?.name!=='Transfer'||payout?.name!=='DemoPayout'||
    transfer.args.from!==operator||transfer.args.to!==recipient||transfer.args.units!==BigInt(units)||
    payout.args.requestId!==requestId||payout.args.recipient!==recipient||payout.args.units!==BigInt(units))throw new Error();
  return hash;
 }catch{
  throw new HttpError(409,'Testnet receipt not verified. Check network, request, recipient and amount, then retry verification after 12 confirmations. Do not resend.');
 }
}
