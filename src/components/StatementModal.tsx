import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {api} from '../services/api';
import {formatLedgerUnits,isLedgerBalances,type LedgerBalance} from '../utils/ledger-display';
import {buildSummary,MAX_PAGES,type StatementEntry as Entry,type StatementPeriod as Period} from '../utils/statement-summary';
import type {InvestmentAccount} from './Dialogs';
import Icon from './Icon';
import AssetLogo from './AssetLogo';
import type {jsPDF as JsPdfDocument} from 'jspdf';
import './statement-modal.css';

type ActivityPage={entries:Entry[];nextCursor:string|null;notice:string};
type Holding={asset:string;name:string;units:string;reservedUnits:string;unreservedUnits:string;decimals:number;priceUnits:string|null;valueUnits:string|null;priceAsOf:string|null;valuation:string};
type PortfolioSnapshot={holdings:Holding[];asOf:string;totalValueUnits:string|null;supportedValueUnits:string;unvaluedAssets:string[];pricingSource:string;notice:string};
type Withdrawal={id:string;asset:string;units:string;decimals:number;state:string;decision:string;created_at:string;payout_prepared:boolean;payout_recorded:boolean;payout_completed:boolean;failure_reason:string|null;refund_recorded:boolean};
type WithdrawalData={requests:Withdrawal[];nextCursor:string|null};
const dollars=(units:string|null)=>{if(units===null)return 'Unavailable';const value=BigInt(units),negative=value<0n,absolute=negative?-value:value,cents=(absolute+500000n)/1000000n;return `${negative?'-':''}$${(cents/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${(cents%100n).toString().padStart(2,'0')}`;};
const withdrawalStatus=(r:Withdrawal)=>r.refund_recorded?'Returned · operator recorded':r.failure_reason?'Unsuccessful · return pending':r.payout_completed?'Completed · operator recorded':r.payout_recorded?'Sent · awaiting confirmation':r.payout_prepared?'Prepared · manual handling':r.state==='consumed'?'Payment record posted':r.state==='released'?(r.decision==='rejected'?'Rejected':'Cancelled'):r.decision==='approved'?'Approved · awaiting payment':r.decision==='reviewing'?'Under review':'Pending review';

const PERIODS:{id:Period;label:string}[]=[
 {id:'30d',label:'Last 30 days'},
 {id:'90d',label:'Last 90 days'},
 {id:'all',label:'All activity'},
];

const fmtDate=(iso:string)=>new Date(iso).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
const fmtDateTime=(iso:string)=>new Date(iso).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
const entryLabel=(entry:Entry)=>entry.admin?'Manual balance update':entry.reversal?'Reversal entry':'Accounting entry';
const pngCache=new Map<string,Promise<string|null>>();
function imageData(path:string){
 let pending=pngCache.get(path);if(!pending){pending=(async()=>{try{const response=await fetch(path,{credentials:'same-origin'});if(!response.ok)return null;const blob=await response.blob();return await new Promise<string|null>(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(typeof reader.result==='string'?reader.result:null);reader.onerror=()=>resolve(null);reader.readAsDataURL(blob);});}catch{return null;}})();pngCache.set(path,pending);}return pending;
}
function assetImagePath(asset:string){
 const symbol=(asset.split(':')[0]||asset).toUpperCase();if(!/^[A-Z0-9]{1,12}$/.test(symbol))return null;
 return [`/assets/asset-logos/${symbol}.png`,`/assets/crypto-logos/${symbol.toLowerCase()}.png`];
}
async function addAssetMark(doc:JsPdfDocument,asset:string,x:number,y:number){
 const candidates=assetImagePath(asset);let data:string|null=null;for(const path of candidates||[]){data=await imageData(path);if(data)break;}
 if(data){doc.addImage(data,'PNG',x,y,16,16);return;}
 doc.setFillColor(226,235,219);doc.circle(x+8,y+8,8,'F');doc.setFont('helvetica','bold');doc.setFontSize(5.5);doc.setTextColor(57,83,56);doc.text((asset.split(':')[0]||asset).slice(0,4).toUpperCase(),x+8,y+10,{align:'center'});
}

async function downloadPdf(account:InvestmentAccount,period:Period,summary:ReturnType<typeof buildSummary>,portfolio:PortfolioSnapshot,withdrawals:WithdrawalData){
 const {jsPDF}=await import('jspdf');
 const doc=new jsPDF({unit:'pt',format:'letter'});
 const pageW=doc.internal.pageSize.getWidth(),pageH=doc.internal.pageSize.getHeight();
 const margin=44;let y=48;
 const FOREST:[number,number,number]=[25,70,55];
 const INK:[number,number,number]=[20,32,26];
 const MUTED:[number,number,number]=[100,116,139];
 const LINE:[number,number,number]=[203,213,225];

 // Branded document header with the approved local wordmark asset.
 doc.setFillColor(...FOREST);doc.rect(0,0,pageW,8,'F');
 const brand=await imageData('/assets/Logo-brand-light.png');
 if(brand)doc.addImage(brand,'PNG',margin,25,112,28);
 else{doc.setFont('helvetica','bold');doc.setFontSize(19);doc.setTextColor(...FOREST);doc.text('INVEMON',margin,46);}
 doc.setFont('helvetica','bold');doc.setFontSize(9);doc.setTextColor(...FOREST);
 doc.text('ACCOUNT DOCUMENT',pageW-margin,34,{align:'right'});
 doc.setFont('helvetica','normal');doc.setFontSize(9);doc.setTextColor(...MUTED);
 doc.text('Account activity & portfolio snapshot',pageW-margin,48,{align:'right'});
 y=72;doc.setDrawColor(...LINE);doc.line(margin,y,pageW-margin,y);y+=22;

 const periodLabel=summary.start?`${fmtDate(summary.start.toISOString())} – ${fmtDate(new Date().toISOString())}`:`All activity through ${fmtDate(new Date().toISOString())}`;
 doc.setFont('helvetica','bold');doc.setFontSize(12);doc.setTextColor(...INK);
 doc.text('Investment Account Report',margin,y);
 doc.setFont('helvetica','normal');doc.setFontSize(9.5);doc.setTextColor(51,65,85);
 doc.text(`Statement Period: ${periodLabel}`,pageW-margin,y,{align:'right'});y+=16;
 doc.text(`Account Holder: ${account.name}`,margin,y);
 doc.text(`Account ID: ••••${(account.serverUserId||'').slice(-8)}`,pageW-margin,y,{align:'right'});y+=14;
 doc.setFontSize(8.5);doc.setTextColor(...MUTED);
 doc.text(`Email: ${account.email}`,margin,y);
 doc.text(`Generated: ${fmtDateTime(new Date().toISOString())}`,pageW-margin,y,{align:'right'});y+=14;
 if(summary.incomplete){doc.setTextColor(180,35,24);doc.text('Partial history: opening balances and totals are not verifiable for this date range.',margin,y);y+=6;}
 y+=20;

 // Balance summary table, paginated independently from transaction detail.
 const rows=summary.rows;
 const drawBalanceHeader=(continued=false)=>{
  doc.setFillColor(247,248,242);doc.setDrawColor(...LINE);doc.rect(margin,y,pageW-margin*2,22,'FD');
  doc.setFont('helvetica','bold');doc.setFontSize(8.5);doc.setTextColor(...FOREST);
  doc.text(`${summary.incomplete?'BALANCE SUMMARY (PARTIAL)':'BALANCE SUMMARY'}${continued?' · CONTINUED':''}`,margin+10,y+15);
  if(summary.incomplete){doc.setFont('helvetica','normal');doc.setFontSize(7.2);doc.setTextColor(180,35,24);doc.text('Opening balances unverified',pageW-margin-10,y+15,{align:'right'});}
  y+=25;doc.setFillColor(241,245,239);doc.rect(margin,y,pageW-margin*2,18,'F');
  doc.setFont('helvetica','bold');doc.setFontSize(7.5);doc.setTextColor(...MUTED);
  doc.text('ASSET',margin+30,y+12);doc.text('OPENING',margin+268,y+12,{align:'right'});doc.text('NET CHANGE',margin+390,y+12,{align:'right'});doc.text('CLOSING',pageW-margin-10,y+12,{align:'right'});y+=25;
 };
 drawBalanceHeader();
 if(!rows.length){doc.setTextColor(...MUTED);doc.setFont('helvetica','normal');doc.setFontSize(8.5);doc.text('No asset balances recorded.',margin+10,y+4);y+=18;}
 for(let rowIndex=0;rowIndex<rows.length;rowIndex++){
  const row=rows[rowIndex];
  if(y+18>pageH-55){doc.addPage();doc.setFillColor(...FOREST);doc.rect(0,0,pageW,6,'F');doc.setFont('helvetica','bold');doc.setFontSize(8);doc.setTextColor(...MUTED);doc.text('INVEMON · ACCOUNT STATEMENT',margin,30);y=42;drawBalanceHeader(true);}
  if(rowIndex%2===1){doc.setFillColor(250,251,248);doc.rect(margin,y-12,pageW-margin*2,18,'F');}
  await addAssetMark(doc,row.asset,margin+8,y-12);
  doc.setTextColor(...INK);doc.setFont('helvetica','bold');doc.setFontSize(8.5);doc.text(row.asset,margin+30,y);
  doc.setFont('helvetica','normal');doc.setTextColor(51,65,85);
  doc.text(formatLedgerUnits(row.opening.toString(),row.decimals),margin+268,y,{align:'right'});
  doc.setTextColor(row.net>=0n?25:180,row.net>=0n?70:30,row.net>=0n?55:30);
  doc.text(`${row.net>0n?'+':''}${formatLedgerUnits(row.net.toString(),row.decimals)}`,margin+390,y,{align:'right'});
  doc.setTextColor(...INK);doc.text(formatLedgerUnits(row.closing.toString(),row.decimals),pageW-margin-10,y,{align:'right'});
  doc.setDrawColor(...LINE);doc.line(margin,y+5,pageW-margin,y+5);y+=18;
 }
 y+=18;

 // Current holdings are a point-in-time snapshot, distinct from period activity.
 doc.setFont('helvetica','bold');doc.setFontSize(10.5);doc.setTextColor(...INK);
 doc.text('CURRENT PORTFOLIO SNAPSHOT',margin,y);y+=13;
 doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(...MUTED);
 doc.text(`As of ${fmtDateTime(portfolio.asOf)} · Estimated portfolio value: ${dollars(portfolio.totalValueUnits)} · Supported subtotal: ${dollars(portfolio.supportedValueUnits)}`,margin,y);y+=12;
 doc.text(`${portfolio.pricingSource}. Reserved and locked amounts are not available to withdraw.`,margin,y);y+=15;
 const drawHoldingsHeader=(continued=false)=>{
  doc.setFillColor(241,245,239);doc.rect(margin,y,pageW-margin*2,18,'F');doc.setFont('helvetica','bold');doc.setFontSize(7);doc.setTextColor(...MUTED);
  doc.text(`ASSET${continued?' · CONTINUED':''}`,margin+6,y+12);doc.text('TOTAL',margin+255,y+12,{align:'right'});doc.text('RESERVED',margin+345,y+12,{align:'right'});doc.text('USD ESTIMATE',pageW-margin-6,y+12,{align:'right'});y+=22;
 };
 drawHoldingsHeader();
 if(!portfolio.holdings.length){doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(...MUTED);doc.text('No holdings recorded in the current snapshot.',margin+6,y+3);y+=17;}
 for(let index=0;index<portfolio.holdings.length;index++){
  const holding=portfolio.holdings[index];
  if(y+18>pageH-55){doc.addPage();doc.setFillColor(...FOREST);doc.rect(0,0,pageW,6,'F');doc.setFont('helvetica','bold');doc.setFontSize(8);doc.setTextColor(...MUTED);doc.text('INVEMON · ACCOUNT STATEMENT',margin,30);y=42;drawHoldingsHeader(true);}
  if(index%2===1){doc.setFillColor(250,251,248);doc.rect(margin,y-11,pageW-margin*2,18,'F');}
  await addAssetMark(doc,holding.asset,margin+6,y-11);doc.setFont('helvetica','bold');doc.setFontSize(7.5);doc.setTextColor(...INK);doc.text(holding.asset,margin+27,y);
  doc.setFont('helvetica','normal');doc.setTextColor(51,65,85);doc.text(formatLedgerUnits(holding.units,holding.decimals),margin+255,y,{align:'right'});doc.text(formatLedgerUnits(holding.reservedUnits,holding.decimals),margin+345,y,{align:'right'});
  const estimate=holding.valueUnits===null?'Unavailable':dollars(holding.valueUnits);doc.text(estimate,pageW-margin-6,y,{align:'right'});doc.setDrawColor(...LINE);doc.line(margin,y+4,pageW-margin,y+4);y+=17;
 }
 if(portfolio.unvaluedAssets.length){doc.setFont('helvetica','normal');doc.setFontSize(7.3);doc.setTextColor(180,35,24);const note=doc.splitTextToSize(`Full portfolio value unavailable; no supported recent price for: ${portfolio.unvaluedAssets.join(', ')}.`,pageW-margin*2);doc.text(note,margin,y+3);y+=note.length*9+8;}
 doc.setFont('helvetica','normal');doc.setFontSize(7.2);doc.setTextColor(...MUTED);const portfolioNote=doc.splitTextToSize(portfolio.notice,pageW-margin*2);doc.text(portfolioNote,margin,y+3);y+=portfolioNote.length*9+14;

 // Withdrawal activity is status history, not proof of an external transfer.
 const periodWithdrawals=withdrawals.requests.filter(request=>!summary.start||new Date(request.created_at)>=summary.start);
 if(periodWithdrawals.length||withdrawals.nextCursor){
  if(y+42>pageH-55){doc.addPage();doc.setFillColor(...FOREST);doc.rect(0,0,pageW,6,'F');y=42;}
  doc.setFont('helvetica','bold');doc.setFontSize(10);doc.setTextColor(...INK);doc.text('WITHDRAWAL REQUESTS',margin,y);y+=14;
  doc.setFont('helvetica','normal');doc.setFontSize(7.5);doc.setTextColor(...MUTED);doc.text('Status records only. Approval, send and completion entries are not independent proof of payment or receipt.',margin,y);y+=14;
  for(const [index,request] of periodWithdrawals.entries()){
   if(y+23>pageH-50){doc.addPage();doc.setFillColor(...FOREST);doc.rect(0,0,pageW,6,'F');doc.setFont('helvetica','bold');doc.setFontSize(8);doc.setTextColor(...MUTED);doc.text('INVEMON · WITHDRAWAL REQUESTS (CONTINUED)',margin,30);y=44;}
   doc.setFont('helvetica','bold');doc.setFontSize(7.4);doc.setTextColor(...INK);doc.text(`${fmtDate(request.created_at)} · ${formatLedgerUnits(request.units,request.decimals)} ${request.asset}`,margin+6,y);
   doc.setFont('helvetica','normal');doc.setTextColor(51,65,85);doc.text(withdrawalStatus(request),pageW-margin-6,y,{align:'right'});doc.setFontSize(6.7);doc.setTextColor(...MUTED);doc.text(`Reference ${request.id}`,margin+6,y+10);doc.setDrawColor(...LINE);doc.line(margin,y+14,pageW-margin,y+14);y+=20;
  }
  if(withdrawals.nextCursor){doc.setFont('helvetica','normal');doc.setFontSize(7);doc.setTextColor(180,35,24);doc.text('Only the latest 100 withdrawal requests are included; older requests are not shown.',margin,y+4);y+=14;}
 }
 y+=8;

 // Transaction detail
 const drawTableHeader=()=>{
  doc.setFillColor(241,245,249);doc.rect(margin,y,pageW-margin*2,20,'F');
  doc.setFont('helvetica','bold');doc.setFontSize(8.5);doc.setTextColor(51,65,85);
  doc.text('DATE',margin+6,y+13);
  doc.text('DESCRIPTION / REFERENCE',margin+96,y+13);
  doc.text('ASSET & CHANGE',margin+276,y+13);
  y+=24;
 };
 doc.setFont('helvetica','bold');doc.setFontSize(10.5);doc.setTextColor(...INK);
 doc.text('TRANSACTION DETAIL',margin,y);y+=10;drawTableHeader();
 doc.setFont('helvetica','normal');doc.setFontSize(8.5);
 const txs=summary.entries;
 if(!txs.length){
  doc.setTextColor(...MUTED);doc.text('No transactions posted during this statement period.',margin+6,y+10);y+=20;
 }else{
  for(let idx=0;idx<txs.length;idx++){
   const entry=txs[idx],amountX=margin+276;
   doc.setFont('helvetica','normal');doc.setFontSize(8.2);
   const amountWidth=pageW-margin-amountX-22;
   const renderedChanges=entry.changes.map(change=>{const text=`${BigInt(change.units)>0n?'+':''}${formatLedgerUnits(change.units,change.decimals)} ${change.asset}`;return {change,lines:doc.splitTextToSize(text,amountWidth) as string[]};});
   const amountLineCount=renderedChanges.reduce((count,item)=>count+item.lines.length,0);
   const rowHeight=Math.max(27,amountLineCount*11+10);
   if(y+rowHeight>pageH-58){doc.addPage();doc.setFillColor(...FOREST);doc.rect(0,0,pageW,6,'F');doc.setFont('helvetica','bold');doc.setFontSize(8);doc.setTextColor(...MUTED);doc.text('INVEMON · ACCOUNT STATEMENT (CONTINUED)',margin,30);y=42;drawTableHeader();doc.setFont('helvetica','normal');doc.setFontSize(8.5);}
   if(idx%2===1){doc.setFillColor(249,251,247);doc.rect(margin,y-11,pageW-margin*2,rowHeight,'F');}
   doc.setTextColor(75,91,79);doc.text(String(entry.created_at).slice(0,10),margin+6,y);
   doc.setFont('helvetica','bold');doc.setTextColor(...INK);doc.text(entryLabel(entry),margin+96,y);
   doc.setFont('helvetica','normal');doc.setFontSize(6.8);doc.setTextColor(...MUTED);doc.text(`Ref. ${entry.id}`,margin+96,y+11);
   doc.setFontSize(8.2);
   if(!entry.changes.length){doc.setTextColor(...MUTED);doc.text('No asset changes listed',amountX+22,y);}
   let changeLine=0;
   for(const item of renderedChanges){
    const {change,lines}=item,lineY=y+changeLine*11;
    await addAssetMark(doc,change.asset,amountX,lineY-7);
    doc.setFont('helvetica','normal');doc.setFontSize(8.2);
    doc.setTextColor(BigInt(change.units)>=0n?25:180,BigInt(change.units)>=0n?70:30,BigInt(change.units)>=0n?55:30);
    doc.text(lines,amountX+21,lineY);
    changeLine+=lines.length;
   }
   y+=rowHeight;
  }
 }
 y+=8;
 doc.setFontSize(7.5);doc.setTextColor(...MUTED);
 const disclaimer='Prepared from Invemon account records. Portfolio values are indicative point-in-time estimates; withdrawal statuses are internal records, not independent proof of payment or receipt. This is not a brokerage statement, trade confirmation, custody record, or tax document.';
 const lines=doc.splitTextToSize(disclaimer,pageW-margin*2);
 if(y+lines.length*10>pageH-46){doc.addPage();doc.setFillColor(...FOREST);doc.rect(0,0,pageW,6,'F');y=44;}
 doc.text(lines,margin,y);

 const totalPages=doc.getNumberOfPages();
 for(let p=1;p<=totalPages;p++){
  doc.setPage(p);doc.setFontSize(8);doc.setTextColor(148,163,184);
  doc.text(`Page ${p} of ${totalPages}`,pageW-margin,pageH-24,{align:'right'});
  doc.text('INVEMON · Investment Account',margin,pageH-24);
 }
 doc.save(`invemon-statement-${period}.pdf`);
}

function downloadCsv(period:Period,summary:ReturnType<typeof buildSummary>,portfolio:PortfolioSnapshot,withdrawals:WithdrawalData){
 const rows=[
  ['Section','Date','Reference','Type','Asset','Amount / units','Status / estimate','Notes'],
  ...summary.rows.flatMap(row=>[['Period balance',summary.start?summary.start.toISOString().slice(0,10):'', '', 'Opening',row.asset,formatLedgerUnits(row.opening.toString(),row.decimals),'','Derived from current closing balance and posted activity'],['Period balance','', '', 'Net change',row.asset,formatLedgerUnits(row.net.toString(),row.decimals),'','Posted entries in selected period'],['Period balance','', '', 'Closing',row.asset,formatLedgerUnits(row.closing.toString(),row.decimals),'','Current recorded ledger balance']]),
  ...portfolio.holdings.map(holding=>['Current portfolio snapshot',portfolio.asOf,'','Holding',holding.asset,formatLedgerUnits(holding.units,holding.decimals),dollars(holding.valueUnits),`Reserved ${formatLedgerUnits(holding.reservedUnits,holding.decimals)}; available ${formatLedgerUnits(holding.unreservedUnits,holding.decimals)}; ${holding.valuation}`]),
  ...withdrawals.requests.filter(request=>!summary.start||new Date(request.created_at)>=summary.start).map(request=>['Withdrawal request',request.created_at,request.id,'Request',request.asset,formatLedgerUnits(request.units,request.decimals),withdrawalStatus(request),'Status record only; not proof of transfer or receipt']),
  ...summary.entries.flatMap(entry=>entry.changes.map(change=>['Posted ledger activity',String(entry.created_at),entry.id,entryLabel(entry),change.asset,formatLedgerUnits(change.units,change.decimals),'','Posted accounting entry'])),
 ];
 if(withdrawals.nextCursor)rows.push(['Notice','','','','','','','Only latest 100 withdrawal requests are included']);
 if(summary.incomplete)rows.push(['Notice','','','','','','','Opening period balances are unverified because activity history is truncated']);
 rows.unshift(['Invemon account report',`Selected period: ${period}`,'','','','','','Current portfolio valuation is a point-in-time estimate; not a tax, custody or settlement statement']);
 const csv=rows.map(row=>row.map(cell=>`"${String(cell).replace(/"/g,'""')}"`).join(',')).join('\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');link.href=url;link.download=`invemon-statement-${period}.csv`;link.click();URL.revokeObjectURL(url);
}

export default function StatementModal({account,onClose}:{account:InvestmentAccount;onClose:()=>void}){
 const [period,setPeriod]=useState<Period>('30d');
 const [balances,setBalances]=useState<LedgerBalance[]|null>(null);
 const [portfolio,setPortfolio]=useState<PortfolioSnapshot|null>(null);
 const [withdrawals,setWithdrawals]=useState<WithdrawalData|null>(null);
 const [entries,setEntries]=useState<Entry[]>([]);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [truncated,setTruncated]=useState(false);
 const generation=useRef(0);

 const load=useCallback(async()=>{
  const current=++generation.current;
  setBusy(true);setError('');setNotice('');
  try{
   const [balanceResult,firstPage,portfolioResult,withdrawalResult]=await Promise.all([
    api<{balances:LedgerBalance[]}>('balances'),
    api<ActivityPage>('balances?view=activity'),
    api<PortfolioSnapshot>('balances?view=portfolio-summary'),
    api<WithdrawalData>('withdrawals'),
   ]);
   if(current!==generation.current)return;
   if(!isLedgerBalances(balanceResult.balances))throw new Error('Invalid balance response');
   const integer=(value:unknown)=>typeof value==='string'&&value.length<=1000&&/^-?\d+$/.test(value);
   if(!portfolioResult||!Array.isArray(portfolioResult.holdings)||!Number.isFinite(Date.parse(portfolioResult.asOf))||!integer(portfolioResult.supportedValueUnits)||!(portfolioResult.totalValueUnits===null||integer(portfolioResult.totalValueUnits))||!Array.isArray(portfolioResult.unvaluedAssets)||!portfolioResult.unvaluedAssets.every(asset=>typeof asset==='string')||typeof portfolioResult.pricingSource!=='string'||typeof portfolioResult.notice!=='string'||!portfolioResult.holdings.every(holding=>holding&&typeof holding.asset==='string'&&typeof holding.name==='string'&&integer(holding.units)&&integer(holding.reservedUnits)&&integer(holding.unreservedUnits)&&Number.isInteger(holding.decimals)&&holding.decimals>=0&&holding.decimals<=30&&(holding.priceUnits===null||integer(holding.priceUnits))&&(holding.valueUnits===null||integer(holding.valueUnits))&&(holding.priceAsOf===null||Number.isFinite(Date.parse(holding.priceAsOf)))))throw new Error('Invalid portfolio snapshot');
   if(!withdrawalResult||!Array.isArray(withdrawalResult.requests)||typeof withdrawalResult.nextCursor!=='string'&&withdrawalResult.nextCursor!==null||!withdrawalResult.requests.every(request=>request&&typeof request.id==='string'&&typeof request.asset==='string'&&integer(request.units)&&Number.isInteger(request.decimals)&&request.decimals>=0&&request.decimals<=30&&typeof request.created_at==='string'&&typeof request.state==='string'&&typeof request.decision==='string'))throw new Error('Invalid withdrawal response');
   const all=[...firstPage.entries];let cursor=firstPage.nextCursor;let pages=1;
   while(cursor&&pages<MAX_PAGES){
    const page=await api<ActivityPage>(`balances?view=activity&before=${encodeURIComponent(cursor)}`);
    if(current!==generation.current)return;
    all.push(...page.entries.filter(e=>!all.some(previous=>previous.id===e.id)));
    cursor=page.nextCursor;pages+=1;
   }
   setBalances(balanceResult.balances);setEntries(all);setPortfolio(portfolioResult);setWithdrawals(withdrawalResult);setTruncated(Boolean(cursor));
  }catch(err){
   if(current===generation.current)setError(err instanceof Error?err.message:'Unable to load statement data.');
  }finally{
   if(current===generation.current)setBusy(false);
  }
 },[]);

 useEffect(()=>{void load();return()=>{generation.current++;};},[load]);
 useEffect(()=>{
  const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose();};
  window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);
 },[onClose]);

 const summary=useMemo(()=>balances?buildSummary(balances,entries,period,truncated):null,[balances,entries,period,truncated]);

 const generate=async()=>{
  if(!summary||!portfolio||!withdrawals)return;
  setBusy(true);setError('');
  try{await downloadPdf(account,period,summary,portfolio,withdrawals);setNotice('Statement PDF downloaded.');}
  catch{setError('Unable to generate the statement PDF. Please try again.');}
  finally{setBusy(false);}
 };

 return <div className="statement-overlay" role="dialog" aria-modal="true" aria-label="Download account statement" onClick={onClose}>
  <div className="statement-sheet" onClick={event=>event.stopPropagation()}>
   <header className="statement-toolbar">
    <div className="statement-title"><img className="statement-brand-logo" src="/assets/Logo-brand-light.png" alt="Invemon"/><div><span>ACCOUNT DOCUMENT</span><h2>Investment account report</h2><p>Ledger activity, withdrawal status and current indicative portfolio snapshot.</p></div></div>
    <button type="button" className="statement-close" onClick={onClose} aria-label="Close statement dialog"><Icon name="close" size={18}/></button>
   </header>
   <div className="statement-body">
    <div className="statement-controls">
     <div className="statement-periods" role="group" aria-label="Statement period">
      {PERIODS.map(option=><button key={option.id} type="button" className={period===option.id?'active':''} aria-pressed={period===option.id} onClick={()=>setPeriod(option.id)}>{option.label}</button>)}
     </div>
     <div className="statement-actions">
      <button type="button" className="db-btn ghost" disabled={busy||!summary||!portfolio||!withdrawals} onClick={()=>summary&&portfolio&&withdrawals&&downloadCsv(period,summary,portfolio,withdrawals)}><Icon name="download" size={15}/> CSV</button>
      <button type="button" className="db-btn" disabled={busy||!summary||!portfolio||!withdrawals} onClick={()=>void generate()}><Icon name="download" size={15}/> {busy?'Preparing…':'Download PDF'}</button>
     </div>
    </div>
    {error&&<p role="alert" className="statement-error">{error}</p>}
    {notice&&<p role="status" className="statement-notice">{notice}</p>}
    {busy&&!summary?<p role="status">Loading statement data…</p>:summary&&<>
     {truncated&&<p role="note" className="statement-note">Only the most recent {MAX_PAGES*30} entries were loaded. Choose “Last 30 days”, or narrow the period, for a complete statement.{summary.incomplete?' Opening balances and totals cannot be fully verified for this selection.':''}</p>}
     {summary.incomplete&&<p role="note" className="statement-note">This selection reaches beyond the loaded history. The PDF will mark opening balances and totals as unverified.</p>}
     <div className="statement-summary">
      <h3>Balance summary</h3>
      {!summary.rows.length?<p>No asset balances recorded.</p>:<div className="statement-table-scroll"><table>
       <thead><tr><th>Asset</th><th>Opening</th><th>Net change</th><th>Closing</th></tr></thead>
       <tbody>{summary.rows.map(row=><tr key={row.asset}><td><span className="statement-asset-cell"><AssetLogo symbol={row.asset.split(':')[0]} size={24}/><span>{row.asset}</span></span></td><td>{formatLedgerUnits(row.opening.toString(),row.decimals)}</td><td className={row.net>=0n?'positive':'negative'}>{row.net>0n?'+':''}{formatLedgerUnits(row.net.toString(),row.decimals)}</td><td>{formatLedgerUnits(row.closing.toString(),row.decimals)}</td></tr>)}</tbody>
      </table></div>}
     </div>
     {portfolio&&<div className="statement-summary">
      <h3>Current portfolio snapshot</h3><p className="statement-note">Snapshot {fmtDateTime(portfolio.asOf)} · Estimated portfolio value: {dollars(portfolio.totalValueUnits)} · Supported subtotal: {dollars(portfolio.supportedValueUnits)}. This is a current indicative valuation, not a historical period-end value or withdrawable-cash figure.</p>
      {!portfolio.holdings.length?<p>No holdings recorded.</p>:<div className="statement-table-scroll"><table><thead><tr><th>Asset / network</th><th>Total units</th><th>Reserved</th><th>Available</th><th>Reference price</th><th>Estimated value</th></tr></thead><tbody>{portfolio.holdings.map(holding=><tr key={holding.asset}><td><span className="statement-asset-cell"><AssetLogo symbol={holding.asset.split(':')[0]} size={22}/><span>{holding.name}<small>{holding.asset}</small></span></span></td><td>{formatLedgerUnits(holding.units,holding.decimals)}</td><td>{formatLedgerUnits(holding.reservedUnits,holding.decimals)}</td><td>{formatLedgerUnits(holding.unreservedUnits,holding.decimals)}</td><td>{holding.priceUnits===null?'Unavailable':`$${formatLedgerUnits(holding.priceUnits,8)}`}<small>{holding.priceAsOf?fmtDateTime(holding.priceAsOf):holding.valuation==='recorded_usd'?'Recorded USD face value':'No recent price'}</small></td><td>{dollars(holding.valueUnits)}</td></tr>)}</tbody></table></div>}
      {portfolio.unvaluedAssets.length>0&&<p className="statement-note">Full value is incomplete; no supported recent price for {portfolio.unvaluedAssets.join(', ')}. Missing prices are not zero.</p>}<p className="statement-note">{portfolio.notice}</p>
     </div>}
     {withdrawals&&<div className="statement-summary">
      <h3>Withdrawal requests</h3><p className="statement-note">Status records are not proof of an external transfer or receipt. Only the latest 100 requests are returned by this report.</p>
      {!withdrawals.requests.filter(request=>!summary.start||new Date(request.created_at)>=summary.start).length?<p>No withdrawal requests in this period.</p>:<div className="statement-table-scroll"><table><thead><tr><th>Date</th><th>Amount / asset</th><th>Status</th><th>Reference</th></tr></thead><tbody>{withdrawals.requests.filter(request=>!summary.start||new Date(request.created_at)>=summary.start).map(request=><tr key={request.id}><td>{fmtDateTime(request.created_at)}</td><td>{formatLedgerUnits(request.units,request.decimals)} {request.asset}</td><td>{withdrawalStatus(request)}</td><td>{request.id}</td></tr>)}</tbody></table></div>}
      {withdrawals.nextCursor&&<p className="statement-note">Older requests exist beyond the latest 100 and are not included here.</p>}
     </div>}
     <div className="statement-detail">
      <h3>Transaction detail <span>{summary.entries.length} {summary.entries.length===1?'entry':'entries'}</span></h3>
      {!summary.entries.length?<p>No transactions posted during this period.</p>:<ol>
       {summary.entries.map(entry=><li key={entry.id}>
        <div><strong>{entryLabel(entry)}</strong><time dateTime={entry.created_at}>{fmtDateTime(entry.created_at)}</time></div>
        <ul>{entry.changes.map(change=><li key={change.asset}><span className="statement-asset-cell"><AssetLogo symbol={change.asset.split(':')[0]} size={22}/>{change.asset}</span><strong className={BigInt(change.units)>=0n?'positive':'negative'}>{BigInt(change.units)>0n?'+':''}{formatLedgerUnits(change.units,change.decimals)}</strong></li>)}</ul>
        <small>Reference {entry.id}</small>
       </li>)}
      </ol>}
     </div>
    </>}
   </div>
  </div>
 </div>;
}
