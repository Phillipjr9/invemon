export type PlanningItem={id:string;name:string;kind:'asset'|'liability';valueCents:string;updatedAt:string};
const integer=(value:unknown):value is string=>typeof value==='string'&&/^\d{1,18}$/.test(value);
export function parsePlanningItems(value:string|null):PlanningItem[]{
 if(!value)return[];
 try{const rows:unknown=JSON.parse(value);if(!Array.isArray(rows))return[];return rows.filter((row):row is PlanningItem=>{if(!row||typeof row!=='object')return false;const item=row as Partial<PlanningItem>;return typeof item.id==='string'&&typeof item.name==='string'&&(item.kind==='asset'||item.kind==='liability')&&integer(item.valueCents)&&typeof item.updatedAt==='string'&&Number.isFinite(Date.parse(item.updatedAt));}).filter(row=>row.name.trim().length>0&&row.name.length<=80).slice(0,100);}catch{return[];}
}
export function parseUsdCents(value:string):string{
 if(typeof value!=='string'||!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value.trim()))throw new Error('Enter a non-negative USD amount with up to two decimals.');
 const [whole,fraction='']=value.trim().split('.');const cents=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
 if(cents>999999999n)throw new Error('Amount is above the supported planning limit.');return cents.toString();
}
export function formatUsdCents(cents:string|bigint){
 const value=BigInt(cents),negative=value<0n,absolute=negative?-value:value;
 return `${negative?'-':''}$${(absolute/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${(absolute%100n).toString().padStart(2,'0')}`;
}
export function formatUsdUnits8(units:string|null){
 if(units===null)return'Unavailable';const value=BigInt(units),negative=value<0n,absolute=negative?-value:value,cents=(absolute+500000n)/1000000n;
 return `${negative?'-':''}$${(cents/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${(cents%100n).toString().padStart(2,'0')}`;
}
/** Educational what-if only; uses customer-entered assumptions and never affects ledger state. */
export function projectSavings(startCents:string,monthlyCents:string,months:number,annualReturnPercent:number):string|null{
 if(!integer(startCents)||!integer(monthlyCents)||!Number.isInteger(months)||months<1||months>360||!Number.isFinite(annualReturnPercent)||annualReturnPercent<0||annualReturnPercent>20)return null;
 const start=Number(BigInt(startCents)),monthly=Number(BigInt(monthlyCents));
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(monthly))return null;
 const monthlyRate=Math.pow(1+annualReturnPercent/100,1/12)-1;
 const factor=Math.pow(1+monthlyRate,months);
 const cents=monthlyRate===0?start+monthly*months:start*factor+monthly*((factor-1)/monthlyRate);
 if(!Number.isFinite(cents)||cents<0||cents>Number.MAX_SAFE_INTEGER)return null;
 return String(Math.round(cents));
}
