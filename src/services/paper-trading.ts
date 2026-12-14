export type PaperInstrumentKind='crypto'|'stock'|'etf'|'bondFund'|'forex';
export type PaperInstrument={id?:string;symbol:string;name:string;kind:PaperInstrumentKind};
export type PaperPosition={instrument:PaperInstrument;quantityMicros:number;costBasisCents:number};
export type PaperTrade={id:string;instrument:PaperInstrument;side:'buy'|'sell';quantityMicros:number;price:number;notionalCents:number;executedAt:string};
export type PaperAccount={version:1;startingCashCents:number;cashCents:number;positions:Record<string,PaperPosition>;trades:PaperTrade[]};
export const PAPER_STARTING_CASH_CENTS=1_000_000; // $10,000 fictional paper cash
const accountKey=(accountId:string)=>`invenmon-paper-v1:${accountId}`;
const symbolKey=(instrument:PaperInstrument)=>`${instrument.kind}:${instrument.symbol.toUpperCase()}`;
const freshAccount=():PaperAccount=>({version:1,startingCashCents:PAPER_STARTING_CASH_CENTS,cashCents:PAPER_STARTING_CASH_CENTS,positions:{},trades:[]});
export function hasStoredPaperAccount(storage:Pick<Storage,'getItem'>,accountId:string){return storage.getItem(accountKey(accountId))!==null;}
export function writePaperAccount(storage:Pick<Storage,'setItem'>,accountId:string,account:PaperAccount){save(storage,accountId,account);}
export function readPaperAccount(storage:Pick<Storage,'getItem'|'setItem'>,accountId:string):PaperAccount{
 const raw=storage.getItem(accountKey(accountId));if(!raw)return freshAccount();
 try{
  const value=JSON.parse(raw) as Partial<PaperAccount>;
  if(value.version!==1||!Number.isSafeInteger(value.cashCents)||!Number.isSafeInteger(value.startingCashCents)||!value.positions||typeof value.positions!=='object'||!Array.isArray(value.trades))return freshAccount();
  return value as PaperAccount;
 }catch{return freshAccount();}
}
function save(storage:Pick<Storage,'setItem'>,accountId:string,account:PaperAccount){storage.setItem(accountKey(accountId),JSON.stringify(account));}
export function resetPaperAccount(storage:Pick<Storage,'setItem'>,accountId:string){const account=freshAccount();save(storage,accountId,account);return account;}
export function applyPaperTrade(storage:Pick<Storage,'getItem'|'setItem'>,accountId:string,instrument:PaperInstrument,side:'buy'|'sell',quantity:number,price:number,now=new Date()):PaperAccount{
 if(!Number.isFinite(quantity)||quantity<=0||quantity>1e9||!Number.isFinite(price)||price<=0||price>1e12)throw new Error('Enter a valid quantity and current market reference price.');
 const quantityMicros=Math.round(quantity*1e6),priceMicros=Math.round(price*1e6);
 if(!Number.isSafeInteger(quantityMicros)||quantityMicros<=0||!Number.isSafeInteger(priceMicros)||priceMicros<=0)throw new Error('Quantity or price is outside the supported paper-trading range.');
 const notionalCents=instrument.kind==='forex'&&instrument.symbol.toUpperCase().startsWith('USD/')?Math.round(quantityMicros/10_000):Math.round(quantityMicros*priceMicros/1e10);
 if(!Number.isSafeInteger(notionalCents)||notionalCents<=0)throw new Error('This order is below the minimum paper-trade value.');
 const account=readPaperAccount(storage,accountId),key=symbolKey(instrument),existing=account.positions[key]||{instrument,quantityMicros:0,costBasisCents:0};
 if(side==='buy'){
  if(notionalCents>account.cashCents)throw new Error('Insufficient simulated cash for this paper order.');
  account.cashCents-=notionalCents;
  account.positions[key]={instrument,quantityMicros:existing.quantityMicros+quantityMicros,costBasisCents:existing.costBasisCents+notionalCents};
 }else{
  if(quantityMicros>existing.quantityMicros)throw new Error('Insufficient simulated holdings to sell.');
  const costRemoved=quantityMicros===existing.quantityMicros?existing.costBasisCents:Math.round(existing.costBasisCents*quantityMicros/existing.quantityMicros);
  account.cashCents+=notionalCents;existing.quantityMicros-=quantityMicros;existing.costBasisCents-=costRemoved;
  if(existing.quantityMicros===0)delete account.positions[key];else account.positions[key]=existing;
 }
 account.trades.unshift({id:crypto.randomUUID(),instrument,side,quantityMicros,price:priceMicros/1e6,notionalCents,executedAt:now.toISOString()});
 account.trades=account.trades.slice(0,100);
 save(storage,accountId,account);return account;
}
export const formatPaperCash=(cents:number)=>`$${(cents/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
export const formatPaperQuantity=(micros:number)=>new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(micros/1e6);
