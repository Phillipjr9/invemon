import { useEffect, useState } from 'react';
import { getCryptoHistory, type CryptoPeriod } from '../services/crypto';
import { NumberTicker } from './NumberTicker';
import './portfolio-live-value-chart.css';

export type PortfolioChartPoint = { at: number; value: number };
type Holding = { asset: string; units: string; decimals: number; valueUnits: string | null; valuation: string };
const providerId: Record<string,string> = {
  'BTC:BITCOIN':'btc-bitcoin','ETH:ETHEREUM':'eth-ethereum','ETH:BASE':'eth-ethereum','ETH:ARBITRUM':'eth-ethereum',
  'SOL:SOLANA':'sol-solana','XRP:XRP':'xrp-xrp','USDC:ETHEREUM':'usdc-usd-coin','USDC:BASE':'usdc-usd-coin','USDC:POLYGON':'usdc-usd-coin',
  'USDT:ETHEREUM':'usdt-tether','USDT:TRON':'usdt-tether',
};
const scaledPrice=(price:number)=>BigInt(price.toFixed(8).replace('.',''));
const money=(value:number)=>value.toLocaleString(undefined,{style:'currency',currency:'USD',maximumFractionDigits:2});
const unitsToDollars=(units:bigint)=>{const absolute=units<0n?-units:units,cents=(absolute+500000n)/1000000n;if(cents>BigInt(Number.MAX_SAFE_INTEGER))return null;return Number(units<0n?-cents:cents)/100;};

export default function PortfolioLiveValueChart({points,hidden,live,holdings}: {points:PortfolioChartPoint[];hidden:boolean;live:boolean;holdings:Holding[]}) {
  const [period,setPeriod]=useState<'SESSION'|CryptoPeriod>('SESSION');
  const [historical,setHistorical]=useState<PortfolioChartPoint[]>([]);
  const [loading,setLoading]=useState(false),[historyError,setHistoryError]=useState(''),[partial,setPartial]=useState(false);
  const holdingSignature=holdings.map(row=>`${row.asset}:${row.units}:${row.decimals}:${row.valuation}`).join('|');
  useEffect(()=>{
    if(period==='SESSION'){setLoading(false);setHistoryError('');return;}
    const controller=new AbortController();setLoading(true);setHistoryError('');
    const assets=[...new Map(holdings.filter(row=>row.valuation!=='recorded_usd'&&BigInt(row.units)!==0n).map(row=>[providerId[row.asset],row])).entries()].filter(([id])=>Boolean(id));
    const excluded=holdings.some(row=>row.valuation!=='recorded_usd'&&BigInt(row.units)!==0n&&!providerId[row.asset]);
    Promise.all(assets.map(async([id])=>[id!,await getCryptoHistory(id!,period,controller.signal)] as const)).then(results=>{
      if(controller.signal.aborted)return;
      if(results.some(([,series])=>!series.length)){setHistorical([]);setPartial(excluded);setHistoryError('Historical market prices are unavailable for one or more supported assets.');setLoading(false);return;}
      const count=Math.max(0,...results.map(([,series])=>series.length));
      const seriesById=new Map(results);
      const cash=holdings.filter(row=>row.valuation==='recorded_usd').reduce((sum,row)=>sum+BigInt(row.valueUnits??'0'),0n);
      if(!count){const cashValue=unitsToDollars(cash);if(cashValue!==null&&(cash!==0n||holdings.every(row=>BigInt(row.units)===0n))){const now=Date.now(),days=period==='1D'?1:period==='1W'?7:30;setHistorical([{at:now-days*86400000,value:cashValue},{at:now,value:cashValue}]);setPartial(excluded);setLoading(false);return;}setHistorical([]);setHistoryError('No historical market prices were returned.');setLoading(false);return;}
      const chart=Array.from({length:count},(_,index)=>{
        const fraction=count===1?0:index/(count-1);let total=cash;let timestamp=Date.now();
        for(const holding of holdings){const id=providerId[holding.asset];if(!id||holding.valuation==='recorded_usd'||BigInt(holding.units)===0n)continue;const series=seriesById.get(id);if(!series?.length)continue;const point=series[Math.min(series.length-1,Math.round(fraction*(series.length-1)))];total+=BigInt(holding.units)*scaledPrice(point.price)/10n**BigInt(holding.decimals);timestamp=Date.parse(point.timestamp);}
        const value=unitsToDollars(total);return value===null?null:{at:timestamp,value};
      }).filter((point):point is PortfolioChartPoint=>point!==null);
      setHistorical(chart);setPartial(excluded);setLoading(false);
    }).catch(error=>{if(!controller.signal.aborted){setHistorical([]);setHistoryError(error instanceof Error?error.message:'Historical market prices are unavailable.');setLoading(false);}});
    return()=>controller.abort();
  },[period,holdingSignature]);
  const shownPoints=period==='SESSION'?points:historical;
  const values=shownPoints.map(point=>point.value);
  const minimum=values.length?Math.min(...values):0,maximum=values.length?Math.max(...values):1,span=maximum-minimum||Math.max(Math.abs(maximum)*.001,.01);
  const width=640,height=180,padX=8,padY=14;
  const path=shownPoints.map((point,index)=>{const x=shownPoints.length<2?width/2:padX+index/(shownPoints.length-1)*(width-padX*2);const y=height-padY-((point.value-minimum)/span)*(height-padY*2);return `${index?'L':'M'}${x.toFixed(1)},${y.toFixed(1)}`;}).join(' ');
  const first=shownPoints[0],last=shownPoints.at(-1);
  const controls:('SESSION'|CryptoPeriod)[]=['SESSION','1D','1W','1M'];
  const description=period==='SESSION'?'samples captured only during this visit':'historical reference prices applied to your current recorded units';
  return <section className="portfolio-live-chart" aria-labelledby="portfolio-live-chart-title">
    <div className="portfolio-live-chart__heading"><div><span>{period==='SESSION'?'LIVE MARKET VIEW':'HISTORICAL MARKET REFERENCE'}</span><h3 id="portfolio-live-chart-title">{period==='SESSION'?'Estimated value during this visit':'Current holdings at historical prices'}</h3></div><div className="portfolio-live-chart__readout"><span className={`portfolio-live-chart__badge${live&&period==='SESSION'?' is-live':''}`}><i aria-hidden="true"/>{period==='SESSION'?(live?'Live stream':'Waiting for stream'):'Reference history'}</span><strong>{hidden?'••••••':loading?'Loading history…':last? <NumberTicker value={last.value} format={{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}} duration={420}/>: 'Waiting for market ticks'}</strong></div></div>
    <div className="portfolio-live-chart__periods" role="group" aria-label="Portfolio chart range">{controls.map(option=><button type="button" key={option} className={period===option?'is-active':''} aria-pressed={period===option} onClick={()=>setPeriod(option)}>{option==='SESSION'?'Session':option}</button>)}</div>
    {hidden?<div className="portfolio-live-chart__empty">Unhide balances to view the chart.</div>:loading?<div className="portfolio-live-chart__empty">Loading historical reference prices…</div>:historyError&&period!=='SESSION'?<div className="portfolio-live-chart__empty" role="status">{historyError}</div>:shownPoints.length?<svg className="portfolio-live-chart__plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Estimated portfolio value, ${description}. ${shownPoints.length} points. ${last?`Latest ${money(last.value)}.`:''}`} preserveAspectRatio="none"><path className="portfolio-live-chart__grid" d={`M0 ${padY}H${width}M0 ${height/2}H${width}M0 ${height-padY}H${width}`}/>{shownPoints.length>1&&<path className="portfolio-live-chart__area" d={`${path} L${width-padX},${height-padY} L${padX},${height-padY} Z`}/>}<path className="portfolio-live-chart__line" d={path}/>{last&&<><circle className={`portfolio-live-chart__pulse${live&&period==='SESSION'?' is-live':''}`} cx={shownPoints.length<2?width/2:width-padX} cy={height-padY-((last.value-minimum)/span)*(height-padY*2)} r="8"/><circle className="portfolio-live-chart__dot" cx={shownPoints.length<2?width/2:width-padX} cy={height-padY-((last.value-minimum)/span)*(height-padY*2)} r="4"/></>}</svg>:<div className="portfolio-live-chart__empty">The chart begins when supported market prices arrive.</div>}
    {!hidden&&shownPoints.length>1&&<div className="portfolio-live-chart__range"><span>Low {money(minimum)}</span><span>High {money(maximum)}</span></div>}
    <div className="portfolio-live-chart__footer"><span>{first?`Start ${new Date(first.at).toLocaleString()}`:'No sample yet'}</span><span>{last?`Latest ${new Date(last.at).toLocaleString()}`:'Market data unavailable'}</span></div>
    <p>{period==='SESSION'?'Session samples use recorded holdings and available live/fallback quotes.':`Reference series: ${description}${partial?' · partial coverage; some assets are excluded':''}.` } Neither view is historical account balance, realized performance, or investment return. Recorded cash is held constant at face value.</p>
  </section>;
}
