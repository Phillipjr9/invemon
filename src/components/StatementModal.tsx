import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {api} from '../services/api';
import {formatLedgerUnits,isLedgerBalances,type LedgerBalance} from '../utils/ledger-display';
import {buildSummary,MAX_PAGES,type StatementEntry as Entry,type StatementPeriod as Period} from '../utils/statement-summary';
import type {InvestmentAccount} from './Dialogs';
import Icon from './Icon';
import './statement-modal.css';

type ActivityPage={entries:Entry[];nextCursor:string|null;notice:string};

const PERIODS:{id:Period;label:string}[]=[
 {id:'30d',label:'Last 30 days'},
 {id:'90d',label:'Last 90 days'},
 {id:'all',label:'All activity'},
];

const fmtDate=(iso:string)=>new Date(iso).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
const fmtDateTime=(iso:string)=>new Date(iso).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
const entryLabel=(entry:Entry)=>entry.admin?'Manual balance update':entry.reversal?'Reversal entry':'Accounting entry';

async function downloadPdf(account:InvestmentAccount,period:Period,summary:ReturnType<typeof buildSummary>){
 const {jsPDF}=await import('jspdf');
 const doc=new jsPDF({unit:'pt',format:'letter'});
 const pageW=doc.internal.pageSize.getWidth(),pageH=doc.internal.pageSize.getHeight();
 const margin=44;let y=48;
 const FOREST:[number,number,number]=[25,70,55];
 const INK:[number,number,number]=[20,32,26];
 const MUTED:[number,number,number]=[100,116,139];
 const LINE:[number,number,number]=[203,213,225];

 // Header band + wordmark
 doc.setFillColor(...FOREST);doc.rect(0,0,pageW,10,'F');
 doc.setFont('helvetica','bold');doc.setFontSize(20);doc.setTextColor(...INK);
 doc.text('INVEMON',margin,y);
 doc.setFont('helvetica','normal');doc.setFontSize(9);doc.setTextColor(...MUTED);
 doc.text('Investment Account',pageW-margin,y-8,{align:'right'});
 doc.text('Account statement',pageW-margin,y+4,{align:'right'});
 y+=22;doc.setDrawColor(...LINE);doc.line(margin,y,pageW-margin,y);y+=18;

 const periodLabel=summary.start?`${fmtDate(summary.start.toISOString())} – ${fmtDate(new Date().toISOString())}`:`All activity through ${fmtDate(new Date().toISOString())}`;
 doc.setFont('helvetica','bold');doc.setFontSize(12);doc.setTextColor(...INK);
 doc.text('Account Statement',margin,y);
 doc.setFont('helvetica','normal');doc.setFontSize(9.5);doc.setTextColor(51,65,85);
 doc.text(`Statement Period: ${periodLabel}`,pageW-margin,y,{align:'right'});y+=16;
 doc.text(`Account Holder: ${account.name}`,margin,y);
 doc.text(`Account ID: ••••${(account.serverUserId||'').slice(-8)}`,pageW-margin,y,{align:'right'});y+=14;
 doc.setFontSize(8.5);doc.setTextColor(...MUTED);
 doc.text(`Email: ${account.email}`,margin,y);
 doc.text(`Generated: ${fmtDateTime(new Date().toISOString())}`,pageW-margin,y,{align:'right'});y+=14;
 if(summary.incomplete){doc.setTextColor(180,35,24);doc.text('Partial history: opening balances and totals are not verifiable for this date range.',margin,y);y+=6;}
 y+=20;

 // Balance summary box
 const rows=summary.rows;
 const boxH=rows.length?30+rows.length*16:34;
 doc.setFillColor(247,248,242);doc.setDrawColor(...LINE);doc.rect(margin,y,pageW-margin*2,boxH,'FD');
 doc.setFont('helvetica','bold');doc.setFontSize(8.5);doc.setTextColor(...FOREST);
 doc.text(summary.incomplete?'BALANCE SUMMARY (PARTIAL)':'BALANCE SUMMARY',margin+10,y+16);
 if(summary.incomplete){doc.setFont('helvetica','normal');doc.setFontSize(7.5);doc.setTextColor(180,35,24);doc.text('Opening balances unverified',pageW-margin-10,y+16,{align:'right'});doc.setFont('helvetica','bold');doc.setFontSize(8.5);}
 doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(...MUTED);
 doc.text('ASSET',margin+10,y+30);
 doc.text('OPENING',margin+180,y+30);
 doc.text('NET CHANGE',margin+300,y+30);
 doc.text('CLOSING',pageW-margin-10,y+30,{align:'right'});
 let rowY=y+46;
 doc.setFontSize(8.5);
 for(const row of rows){
  doc.setTextColor(...INK);doc.text(row.asset,margin+10,rowY);
  doc.setTextColor(51,65,85);
  doc.text(formatLedgerUnits(row.opening.toString(),row.decimals),margin+180,rowY);
  doc.setTextColor(row.net>=0n?25:180,row.net>=0n?70:30,row.net>=0n?55:30);
  doc.text(`${row.net>0n?'+':''}${formatLedgerUnits(row.net.toString(),row.decimals)}`,margin+300,rowY);
  doc.setTextColor(...INK);
  doc.text(formatLedgerUnits(row.closing.toString(),row.decimals),pageW-margin-10,rowY,{align:'right'});
  rowY+=16;
 }
 if(!rows.length){doc.setTextColor(...MUTED);doc.text('No asset balances recorded.',margin+10,y+30);}
 y+=boxH+20;

 // Transaction detail
 const drawTableHeader=()=>{
  doc.setFillColor(241,245,249);doc.rect(margin,y,pageW-margin*2,20,'F');
  doc.setFont('helvetica','bold');doc.setFontSize(8.5);doc.setTextColor(51,65,85);
  doc.text('DATE',margin+6,y+13);
  doc.text('DESCRIPTION',margin+90,y+13);
  doc.text('ASSET CHANGES',margin+300,y+13);
  y+=24;
 };
 doc.setFont('helvetica','bold');doc.setFontSize(10.5);doc.setTextColor(...INK);
 doc.text('TRANSACTION DETAIL',margin,y);y+=10;drawTableHeader();
 doc.setFont('helvetica','normal');doc.setFontSize(8.5);
 const txs=summary.entries;
 if(!txs.length){
  doc.setTextColor(...MUTED);doc.text('No transactions posted during this statement period.',margin+6,y+10);y+=20;
 }else{
  txs.forEach((entry,idx)=>{
   if(y>pageH-60){doc.addPage();y=48;drawTableHeader();doc.setFont('helvetica','normal');doc.setFontSize(8.5);}
   if(idx%2===1){doc.setFillColor(250,251,252);doc.rect(margin,y-10,pageW-margin*2,16,'F');}
   doc.setTextColor(51,65,85);doc.text(String(entry.created_at).slice(0,10),margin+6,y);
   doc.setTextColor(15,23,42);doc.text(entryLabel(entry).slice(0,40),margin+90,y);
   const changes=entry.changes.map(c=>`${BigInt(c.units)>0n?'+':''}${formatLedgerUnits(c.units,c.decimals)} ${c.asset}`).join('  ·  ');
   doc.setTextColor(51,65,85);doc.text(changes.slice(0,72),margin+300,y);
   y+=16;
  });
 }
 y+=8;
 doc.setFontSize(7.5);doc.setTextColor(...MUTED);
 const disclaimer='This statement reflects posted accounting entries only. It is not a trade confirmation, settlement guarantee, custody record, or tax document.';
 const lines=doc.splitTextToSize(disclaimer,pageW-margin*2);
 doc.text(lines,margin,y);

 const totalPages=doc.getNumberOfPages();
 for(let p=1;p<=totalPages;p++){
  doc.setPage(p);doc.setFontSize(8);doc.setTextColor(148,163,184);
  doc.text(`Page ${p} of ${totalPages}`,pageW-margin,pageH-24,{align:'right'});
  doc.text('INVEMON · Investment Account',margin,pageH-24);
 }
 doc.save(`invemon-statement-${period}.pdf`);
}

function downloadCsv(period:Period,summary:ReturnType<typeof buildSummary>){
 const rows=[
  ['Date','Reference','Type','Asset','Amount'],
  ...summary.entries.flatMap(entry=>entry.changes.map(change=>[String(entry.created_at).slice(0,10),entry.id,entryLabel(entry),change.asset,formatLedgerUnits(change.units,change.decimals)])),
 ];
 const csv=rows.map(row=>row.map(cell=>`"${String(cell).replace(/"/g,'""')}"`).join(',')).join('\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');link.href=url;link.download=`invemon-statement-${period}.csv`;link.click();URL.revokeObjectURL(url);
}

export default function StatementModal({account,onClose}:{account:InvestmentAccount;onClose:()=>void}){
 const [period,setPeriod]=useState<Period>('30d');
 const [balances,setBalances]=useState<LedgerBalance[]|null>(null);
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
   const [balanceResult,firstPage]=await Promise.all([
    api<{balances:LedgerBalance[]}>('balances'),
    api<ActivityPage>('balances?view=activity'),
   ]);
   if(current!==generation.current)return;
   if(!isLedgerBalances(balanceResult.balances))throw new Error('Invalid balance response');
   const all=[...firstPage.entries];let cursor=firstPage.nextCursor;let pages=1;
   while(cursor&&pages<MAX_PAGES){
    const page=await api<ActivityPage>(`balances?view=activity&before=${encodeURIComponent(cursor)}`);
    if(current!==generation.current)return;
    all.push(...page.entries.filter(e=>!all.some(previous=>previous.id===e.id)));
    cursor=page.nextCursor;pages+=1;
   }
   setBalances(balanceResult.balances);setEntries(all);setTruncated(Boolean(cursor));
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
  if(!summary)return;
  setBusy(true);setError('');
  try{await downloadPdf(account,period,summary);setNotice('Statement PDF downloaded.');}
  catch{setError('Unable to generate the statement PDF. Please try again.');}
  finally{setBusy(false);}
 };

 return <div className="statement-overlay" role="dialog" aria-modal="true" aria-label="Download account statement" onClick={onClose}>
  <div className="statement-sheet" onClick={event=>event.stopPropagation()}>
   <header className="statement-toolbar">
    <div className="statement-title"><Icon name="file" size={18}/><div><h2>Account statement</h2><p>Posted accounting entries. Not a tax or settlement document.</p></div></div>
    <button type="button" className="statement-close" onClick={onClose} aria-label="Close statement dialog"><Icon name="close" size={18}/></button>
   </header>
   <div className="statement-body">
    <div className="statement-controls">
     <div className="statement-periods" role="group" aria-label="Statement period">
      {PERIODS.map(option=><button key={option.id} type="button" className={period===option.id?'active':''} aria-pressed={period===option.id} onClick={()=>setPeriod(option.id)}>{option.label}</button>)}
     </div>
     <div className="statement-actions">
      <button type="button" className="db-btn ghost" disabled={busy||!summary||!summary.entries.length} onClick={()=>downloadCsv(period,summary!)}><Icon name="download" size={15}/> CSV</button>
      <button type="button" className="db-btn" disabled={busy||!summary} onClick={()=>void generate()}><Icon name="download" size={15}/> {busy?'Preparing…':'Download PDF'}</button>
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
       <tbody>{summary.rows.map(row=><tr key={row.asset}><td>{row.asset}</td><td>{formatLedgerUnits(row.opening.toString(),row.decimals)}</td><td className={row.net>=0n?'positive':'negative'}>{row.net>0n?'+':''}{formatLedgerUnits(row.net.toString(),row.decimals)}</td><td>{formatLedgerUnits(row.closing.toString(),row.decimals)}</td></tr>)}</tbody>
      </table></div>}
     </div>
     <div className="statement-detail">
      <h3>Transaction detail <span>{summary.entries.length} {summary.entries.length===1?'entry':'entries'}</span></h3>
      {!summary.entries.length?<p>No transactions posted during this period.</p>:<ol>
       {summary.entries.map(entry=><li key={entry.id}>
        <div><strong>{entryLabel(entry)}</strong><time dateTime={entry.created_at}>{fmtDateTime(entry.created_at)}</time></div>
        <ul>{entry.changes.map(change=><li key={change.asset}><span>{change.asset}</span><strong className={BigInt(change.units)>=0n?'positive':'negative'}>{BigInt(change.units)>0n?'+':''}{formatLedgerUnits(change.units,change.decimals)}</strong></li>)}</ul>
        <small>Reference {entry.id}</small>
       </li>)}
      </ol>}
     </div>
    </>}
   </div>
  </div>
 </div>;
}
