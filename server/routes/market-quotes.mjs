import {headers,guard,fail,HttpError,session,rateLimit} from '../core.mjs';

const SYMBOL_EXCHANGES={VTI:'AMEX',VOO:'AMEX',QQQ:'NASDAQ',SCHD:'AMEX',AAPL:'NASDAQ',MSFT:'NASDAQ',NVDA:'NASDAQ',AMZN:'NASDAQ',META:'NASDAQ',GOOGL:'NASDAQ',JPM:'NYSE',TSLA:'NASDAQ',ASML:'NASDAQ',SAP:'NYSE',AZN:'NASDAQ',BHP:'NYSE',TM:'NYSE',BND:'NASDAQ',TLT:'NASDAQ'};
const cache=new Map();const TTL=20_000;
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET']);const user=await session(req);await rateLimit(req,`paper-market-quote-${user.id}`,60);
  const symbol=String(req.query?.symbol||'').trim().toUpperCase();if(!Object.hasOwn(SYMBOL_EXCHANGES,symbol))throw new HttpError(400,'This instrument is not enabled for paper-trading quotes.');
  const cached=cache.get(symbol);if(cached&&Date.now()-cached.at<TTL)return res.status(200).json(cached.value);
  const key=process.env.TWELVE_DATA_API_KEY;if(!key)throw new HttpError(503,'Equity paper-trading quotes are not configured yet.');
  let response;
  try{response=await fetch(`https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbol)}&exchange=${encodeURIComponent(SYMBOL_EXCHANGES[symbol])}`, {headers:{Authorization:`apikey ${key}`,Accept:'application/json'},signal:AbortSignal.timeout(8000)});}catch{throw new HttpError(503,'The market quote provider is temporarily unavailable.');}
  if(!response.ok)throw new HttpError(response.status===429?429:503,'The market quote provider is temporarily unavailable.');
  let quote;try{quote=await response.json();}catch{throw new HttpError(503,'The market quote provider returned an invalid response.');}
  const price=Number(quote?.close),providerTimestamp=Number(quote?.timestamp),timestamp=Number.isFinite(providerTimestamp)&&providerTimestamp>0?providerTimestamp*1000:Date.parse(quote?.datetime||'');
  if(typeof quote?.symbol!=='string'||quote.symbol.toUpperCase()!==symbol||!Number.isFinite(price)||price<=0||!Number.isFinite(timestamp))throw new HttpError(503,'A current reference quote is unavailable for this instrument.');
  const result={symbol,price,observedAt:new Date(timestamp).toISOString(),marketOpen:quote.is_market_open===true,source:'Twelve Data',quoteType:'reference-only'};
  cache.set(symbol,{at:Date.now(),value:result});return res.status(200).json(result);
 }catch(error){return fail(res,error);}
}
