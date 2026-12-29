export type LedgerBalance={asset:string;units:string;decimals:number;reservedUnits?:string;unreservedUnits?:string};
/** Human-facing label for a ledger asset; keep network/account qualifiers internal. */
export function displayAssetCode(asset:string){
 if(asset.startsWith('CP:'))return asset.slice(3).split('-')[0].toUpperCase();
 return asset.includes(':')?asset.slice(0,asset.indexOf(':')):asset;
}
/** Exact atomic-unit display, without converting financial values to Number. */
export function formatLedgerUnits(units:string,decimals:number){
 if(!/^-?\d+$/.test(units)||!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error('Invalid ledger amount');
 const value=BigInt(units),negative=value<0n;const digits=(negative?-value:value).toString().padStart(decimals+1,'0');
 const whole=(decimals?digits.slice(0,-decimals):digits).replace(/\B(?=(\d{3})+(?!\d))/g,',');
 const fraction=decimals?digits.slice(-decimals).replace(/0+$/,''):'';
 return `${negative?'-':''}${whole}${fraction?'.'+fraction:''}`;
}

/** Validate a response before rendering or performing BigInt balance arithmetic. */
export function isLedgerBalances(value:unknown):value is LedgerBalance[]{
 const integer=(v:unknown)=>typeof v==='string'&&v.length<=1000&&/^-?\d+$/.test(v);
 return Array.isArray(value)&&value.every(b=>b&&typeof b.asset==='string'&&b.asset.length>0&&integer(b.units)&&Number.isInteger(b.decimals)&&b.decimals>=0&&b.decimals<=30&&((b.asset!=='USD'&&b.asset!=='USD:BANK')||b.decimals===2)&&(b.reservedUnits===undefined||integer(b.reservedUnits))&&(b.unreservedUnits===undefined||integer(b.unreservedUnits)));
}

/** USD face-value display only. Distinct ledger assets are not interchangeable for trading. */
export function isUsdLedgerBalance(balance:LedgerBalance){return (balance.asset==='USD'||balance.asset==='USD:BANK')&&balance.decimals===2;}
export function summarizeUsdLedger(balances:LedgerBalance[]){
 const rows=balances.filter(isUsdLedgerBalance);
 return {total:rows.reduce((sum,b)=>sum+BigInt(b.units),0n),reserved:rows.every(b=>b.reservedUnits!==undefined)?rows.reduce((sum,b)=>sum+BigInt(b.reservedUnits!),0n):undefined,unreserved:rows.every(b=>b.unreservedUnits!==undefined)?rows.reduce((sum,b)=>sum+BigInt(b.unreservedUnits!),0n):undefined};
}
