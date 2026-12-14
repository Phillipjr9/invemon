import {headers,guard,fail,HttpError,session,rateLimit} from '../core.mjs';
import {resolveMarketInstrument} from '../market-instruments.mjs';
const cache=new Map();
const cacheTtl=interval=>['1min','5min'].includes(interval)?15_000:['15min','30min','1h','4h'].includes(interval)?60_000:5*60_000;
const normalized=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET']);const user=await session(req);await rateLimit(req,`paper-market-history-${user.id}`,30);
  const type=String(req.query?.type||'').trim().toLowerCase(),symbol=String(req.query?.symbol||'').trim().toUpperCase(),interval=String(req.query?.interval||'1day');
  if(!['1min','5min','15min','30min','1h','4h','1day','1week','1month'].includes(interval))throw new HttpError(400,'Choose a supported historical interval.');
  const instrument=resolveMarketInstrument(type,symbol);if(!instrument)throw new HttpError(400,'This instrument is not enabled for Twelve Data history.');
  const cacheKey=`${type}:${symbol}:${interval}`,cached=cache.get(cacheKey);if(cached&&Date.now()-cached.at<cacheTtl(interval))return res.status(200).json(cached.value);
  const key=process.env.TWELVE_DATA_API_KEY;if(!key)throw new HttpError(503,'Twelve Data market history is not configured yet.');
  const params=new URLSearchParams({symbol:instrument.providerSymbol,interval,outputsize:'250'});if(instrument.exchange)params.set('exchange',instrument.exchange);
  let response;try{response=await fetch(`https://api.twelvedata.com/time_series?${params}`,{headers:{Authorization:`apikey ${key}`,Accept:'application/json'},signal:AbortSignal.timeout(8000)});}catch{throw new HttpError(503,'The market history provider is temporarily unavailable.');}
  if(!response.ok)throw new HttpError(response.status===429?429:503,'The market history provider is temporarily unavailable.');
  let data;try{data=await response.json();}catch{throw new HttpError(503,'The market history provider returned an invalid response.');}
  if(!data?.meta?.symbol||normalized(data.meta.symbol)!==normalized(instrument.providerSymbol)||!Array.isArray(data.values))throw new HttpError(503,'Historical data is unavailable for this instrument.');
  const points=data.values.map(point=>({timestamp:Date.parse(point.datetime),open:Number(point.open),high:Number(point.high),low:Number(point.low),close:Number(point.close),volume:point.volume===undefined?null:Number(point.volume)})).filter(point=>Number.isFinite(point.timestamp)&&Number.isFinite(point.open)&&Number.isFinite(point.high)&&Number.isFinite(point.low)&&Number.isFinite(point.close)&&point.open>0&&point.high>0&&point.low>0&&point.close>0&&(point.volume===null||Number.isFinite(point.volume)&&point.volume>=0)).slice(0,250).map(point=>({observedAt:new Date(point.timestamp).toISOString(),open:point.open,high:point.high,low:point.low,close:point.close,volume:point.volume}));
  if(!points.length)throw new HttpError(503,'Historical data is unavailable for this instrument.');
  const result={symbol,type,interval,source:'Twelve Data',quoteType:'historical-reference-only',points};cache.set(cacheKey,{at:Date.now(),value:result});return res.status(200).json(result);
 }catch(error){return fail(res,error);}
}
