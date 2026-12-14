import {useEffect,useMemo,useRef,useState} from 'react';
import {CandlestickSeries,ColorType,createChart,CrosshairMode,HistogramSeries,LineSeries} from 'lightweight-charts';
import {getPaperMarketHistory,type MarketInterval,type PaperHistoryPoint,type PaperMarketType} from '../services/paper-market-quotes';
import './advanced-market-chart.css';

const intervals:MarketInterval[]=['1min','5min','15min','30min','1h','4h','1day','1week','1month'];
const labels:Record<MarketInterval,string>={'1min':'1m','5min':'5m','15min':'15m','30min':'30m','1h':'1H','4h':'4H','1day':'1D','1week':'1W','1month':'1M'};
const asChartTime=(date:string)=>Math.floor(Date.parse(date)/1000);
export default function AdvancedMarketChart({symbol,name,type='equity'}:{symbol:string;name?:string;type?:PaperMarketType}){
 const host=useRef<HTMLDivElement>(null),[interval,setInterval]=useState<MarketInterval>('1day'),[points,setPoints]=useState<PaperHistoryPoint[]>([]),[hovered,setHovered]=useState<PaperHistoryPoint|null>(null),[loading,setLoading]=useState(false),[sma20,setSma20]=useState(false),[sma50,setSma50]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0),[dark,setDark]=useState(document.documentElement.dataset.theme==='dark');
 useEffect(()=>{const observer=new MutationObserver(()=>setDark(document.documentElement.dataset.theme==='dark'));observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});return()=>observer.disconnect();},[]);
 useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');setHovered(null);getPaperMarketHistory(symbol,type,controller.signal,interval).then(result=>{if(!controller.signal.aborted)setPoints(result.points);}).catch(e=>{if(!controller.signal.aborted){setPoints([]);setError(e instanceof Error?e.message:'Historical market data is unavailable.');}}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[symbol,type,interval,retry]);
 const last=points[0],previous=points[1],activeBar=hovered||last,change=last&&previous?((last.close-previous.close)/previous.close)*100:null;
 const displayTime=activeBar?new Date(activeBar.observedAt).toLocaleString():'';
 const candleData=useMemo(()=>points.map(point=>({time:asChartTime(point.observedAt) as never,open:point.open,high:point.high,low:point.low,close:point.close})).sort((a,b)=>(a.time as number)-(b.time as number)),[points]);
 const volumeData=useMemo(()=>points.filter(point=>point.volume!==null).map(point=>({time:asChartTime(point.observedAt) as never,value:point.volume||0,color:point.close>=point.open?'#35a87980':'#e05a5a80'})).sort((a,b)=>(a.time as number)-(b.time as number)),[points]);
 const smaData=(windowSize:number)=>candleData.flatMap((bar,index)=>index<windowSize-1?[]:[{time:bar.time,value:candleData.slice(index-windowSize+1,index+1).reduce((sum,item)=>sum+item.close,0)/windowSize}]);
 const sma20Data=useMemo(()=>smaData(20),[candleData]),sma50Data=useMemo(()=>smaData(50),[candleData]);
 useEffect(()=>{
  const element=host.current;if(!element||!candleData.length)return;
  const background=dark?'#111a23':'#ffffff',text=dark?'#aab6c4':'#526173',grid=dark?'#273440':'#edf1f4';
  const chart=createChart(element,{width:Math.max(280,element.clientWidth),height:370,layout:{background:{type:ColorType.Solid,color:background},textColor:text,fontFamily:'Inter,system-ui,sans-serif'},grid:{vertLines:{color:grid},horzLines:{color:grid}},crosshair:{mode:CrosshairMode.Normal,vertLine:{labelBackgroundColor:'#456a87'},horzLine:{labelBackgroundColor:'#456a87'}},rightPriceScale:{borderColor:grid,scaleMargins:{top:.08,bottom:.24}},timeScale:{borderColor:grid,timeVisible:interval!=='1day'&&interval!=='1week'&&interval!=='1month',secondsVisible:false,rightOffset:5,barSpacing:8},localization:{locale:'en-US'},handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:true},handleScale:{mouseWheel:true,pinch:true,axisPressedMouseMove:true}});
  const candles=chart.addSeries(CandlestickSeries,{upColor:'#24a879',downColor:'#e35d66',borderVisible:false,wickUpColor:'#24a879',wickDownColor:'#e35d66',priceLineVisible:true});candles.setData(candleData);
  const barsByTime=new Map(points.map(point=>[asChartTime(point.observedAt),point]));
  chart.subscribeCrosshairMove(param=>{const time=typeof param.time==='number'?param.time:null;setHovered(time===null?null:barsByTime.get(time)||null);});
  if(volumeData.length){chart.priceScale('volume').applyOptions({scaleMargins:{top:.82,bottom:0},borderVisible:false});const volume=chart.addSeries(HistogramSeries,{priceScaleId:'volume',priceFormat:{type:'volume'},lastValueVisible:false,priceLineVisible:false});volume.setData(volumeData);}
  if(sma20){const average=chart.addSeries(LineSeries,{color:'#e5a524',lineWidth:2,priceLineVisible:false,lastValueVisible:false});average.setData(sma20Data);}
  if(sma50){const average=chart.addSeries(LineSeries,{color:'#7f66d8',lineWidth:2,priceLineVisible:false,lastValueVisible:false});average.setData(sma50Data);}
  chart.timeScale().fitContent();
  const resize=new ResizeObserver(entries=>{if(entries[0])chart.applyOptions({width:Math.max(280,entries[0].contentRect.width)});});resize.observe(element);
  return()=>{resize.disconnect();chart.remove();};
 },[candleData,volumeData,points,dark,interval,sma20,sma50,sma20Data,sma50Data]);
 return <section className="advanced-market-chart" aria-label={`${name||symbol} advanced price chart`}>
  <header className="advanced-chart-head"><div><span className="advanced-chart-eyebrow">TWELVE DATA · OHLC</span><h3>{name||symbol} <small>{symbol}</small></h3></div><div className="advanced-chart-stat"><span>{hovered?'CROSSHAIR CLOSE':'LAST CLOSE'}</span><strong>{activeBar?activeBar.close.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8}):'—'}</strong>{change!==null&&<small className={change>=0?'positive':'negative'}>{change>=0?'+':''}{change.toFixed(2)}% vs prior bar</small>}</div></header>
  <div className="advanced-chart-toolbar" role="group" aria-label="Chart interval">{intervals.map(value=><button key={value} type="button" className={interval===value?'active':''} aria-pressed={interval===value} onClick={()=>setInterval(value)}>{labels[value]}</button>)}<i className="advanced-chart-separator" aria-hidden="true"/><button type="button" className={sma20?'active':''} aria-pressed={sma20} onClick={()=>setSma20(v=>!v)}>SMA 20</button><button type="button" className={sma50?'active':''} aria-pressed={sma50} onClick={()=>setSma50(v=>!v)}>SMA 50</button><span className="advanced-chart-tools-note">Scroll to zoom · drag to pan</span></div>
  {activeBar&&<div className="advanced-chart-ohlc" aria-live="polite">{[['O',activeBar.open],['H',activeBar.high],['L',activeBar.low],['C',activeBar.close],['Vol',activeBar.volume]].map(([label,value])=><span key={String(label)}><small>{label}</small><strong>{value===null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:8})}</strong></span>)}<time>{displayTime}</time></div>}
  {loading&&<p className="advanced-chart-status" role="status">Loading {labels[interval]} OHLC history…</p>}{error&&<div className="advanced-chart-error" role="alert">{error} <button type="button" onClick={()=>setRetry(value=>value+1)}>Retry</button></div>}
  <div className="advanced-chart-canvas" ref={host} aria-label="Interactive candlestick chart with volume" />
  <footer className="advanced-chart-foot"><span>{points.length?`${points.length} bars · Latest provider bar ${displayTime}`:'No chart data loaded'}</span><span>Drag to pan · wheel/pinch to zoom · crosshair shows OHLC values · <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Lightweight Charts by TradingView</a></span></footer>
 </section>;
}
