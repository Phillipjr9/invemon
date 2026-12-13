import type {LedgerBalance} from './ledger-display';

export type StatementEntry={id:string;created_at:string;reversal:boolean;admin?:boolean;changes:LedgerBalance[]};
export type StatementPeriod='30d'|'90d'|'all';
export type StatementRow={asset:string;decimals:number;opening:bigint;net:bigint;closing:bigint};

/** Ten 30-entry pages matches the ledger activity endpoint's window. */
export const MAX_PAGES=10;

export function periodStart(period:StatementPeriod){
 if(period==='all')return null;
 const days=period==='30d'?30:90;
 const start=new Date();start.setUTCDate(start.getUTCDate()-days);start.setUTCHours(0,0,0,0);
 return start;
}

/**
 * Derive opening/closing balances from the customer's current balances and the
 * posted ledger entries. Entries arrive newest-first and paginate backwards, so
 * every entry inside a recent window is present. When older pages were never
 * loaded, a long window cannot prove its opening balance and is flagged.
 */
export function buildSummary(balances:LedgerBalance[],entries:StatementEntry[],period:StatementPeriod,truncated:boolean){
 const start=periodStart(period);
 const inPeriod=start?entries.filter(e=>new Date(e.created_at)>=start):entries;
 const assets=new Map<string,{decimals:number;closing:bigint;net:bigint}>();
 for(const balance of balances)assets.set(balance.asset,{decimals:balance.decimals,closing:BigInt(balance.units),net:0n});
 for(const entry of inPeriod)for(const change of entry.changes){
  const row=assets.get(change.asset)||{decimals:change.decimals,closing:0n,net:0n};
  row.net+=BigInt(change.units);assets.set(change.asset,row);
 }
 const rows:StatementRow[]=[...assets.entries()]
  .map(([asset,row])=>({asset,decimals:row.decimals,opening:row.closing-row.net,net:row.net,closing:row.closing}))
  .sort((a,b)=>a.asset.localeCompare(b.asset));
 return {
  entries:[...inPeriod].sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime()),
  rows,
  start,
  incomplete:truncated&&(period==='all'||period==='90d'),
 };
}
