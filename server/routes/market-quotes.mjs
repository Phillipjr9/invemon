import {headers,guard,fail,HttpError,session,rateLimit} from '../core.mjs';
import {resolveMarketInstrument} from '../market-instruments.mjs';
const cache=new Map();const TTL=60_000;
const normalized=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET']);const user=await session(req);await rateLimit(req,`paper-market-quote-${user.id}`,60);
  const type=String(req.query?.type||'equity').trim().toLowerCase(),symbol=String(req.query?.symbol||'').trim().toUpperCase();
  const instrument=resolveMarketInstrument(type,symbol);
  if(!instrument)throw new HttpError(400,'This instrument is not enabled for Twelve Data market quotes.');
  const {providerSymbol,exchange}=instrument;
  const cacheKey=`${type}:${symbol}`,cached=cache.get(cacheKey);if(cached&&Date.now()-cached.at<TTL)return res.status(200).json(cached.value);
  const key=process.env.TWELVE_DATA_API_KEY;if(!key)throw new HttpError(503,'Twelve Data market quotes are not configured yet.');
  const params=new URLSearchParams({symbol:providerSymbol});if(exchange)params.set('exchange',exchange);
  let response;
  try{response=await fetch(`https://api.twelvedata.com/quote?${params}`,{headers:{Authorization:`apikey ${key}`,Accept:'application/json'},signal:AbortSignal.timeout(8000)});}catch{throw new HttpError(503,'The market quote provider is temporarily unavailable.');}
  if(!response.ok)throw new HttpError(response.status===429?429:503,'The market quote provider is temporarily unavailable.');
  let quote;try{quote=await response.json();}catch{throw new HttpError(503,'The market quote provider returned an invalid response.');}
  const price=Number(quote?.close),providerTimestamp=Number(quote?.timestamp),timestamp=Number.isFinite(providerTimestamp)&&providerTimestamp>0?providerTimestamp*1000:Date.parse(quote?.datetime||'');
  if(typeof quote?.symbol!=='string'||normalized(quote.symbol)!==normalized(providerSymbol)||!Number.isFinite(price)||price<=0||!Number.isFinite(timestamp))throw new HttpError(503,'A current reference quote is unavailable for this instrument.');
  const result={symbol,price,observedAt:new Date(timestamp).toISOString(),marketOpen:type==='crypto'?true:quote.is_market_open===true,source:'Twelve Data',quoteType:'reference-only',market:type};
  cache.set(cacheKey,{at:Date.now(),value:result});return res.status(200).json(result);
 }catch(error){return fail(res,error);}
}
