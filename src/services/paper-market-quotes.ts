export type PaperMarketType='equity'|'crypto'|'forex';
export type PaperMarketQuote={symbol:string;price:number;observedAt:string;marketOpen:boolean;source:string;quoteType:'reference-only';market:PaperMarketType};
export const TWELVE_DATA_CRYPTO_SYMBOLS=new Set(['BTC','ETH','SOL','XRP','ADA','DOGE','LTC','LINK','AVAX','DOT','BNB','USDT','USDC']);
export const TWELVE_DATA_CRYPTO_IDS=new Set(['btc-bitcoin','eth-ethereum','sol-solana','xrp-xrp','ada-cardano','doge-dogecoin','ltc-litecoin','link-chainlink','avax-avalanche','dot-polkadot','bnb-binance-coin','usdt-tether','usdc-usd-coin']);
export const SUPPORTED_FOREX_PAIRS=['EUR/USD','GBP/USD','USD/JPY','USD/CHF','USD/CAD','AUD/USD','NZD/USD','USD/CNY','USD/MXN','USD/INR','USD/SGD','USD/HKD'] as const;
export type MarketInterval='1min'|'5min'|'15min'|'30min'|'1h'|'4h'|'1day'|'1week'|'1month';
export type PaperHistoryPoint={observedAt:string;open:number;high:number;low:number;close:number;volume:number|null};
export const SUPPORTED_EQUITY_SYMBOLS=new Set(['VTI','VOO','QQQ','SCHD','AAPL','MSFT','NVDA','AMZN','META','GOOGL','JPM','TSLA','ASML','SAP','AZN','BHP','TM','BND','TLT']);
export async function getPaperMarketHistory(symbol:string,type:PaperMarketType,signal?:AbortSignal,interval:MarketInterval='1day'){
 const response=await fetch(`/api/market-history?type=${type}&symbol=${encodeURIComponent(symbol)}&interval=${interval}`,{signal,headers:{Accept:'application/json'}});
 if(!response.ok){let message='Historical market data is unavailable.';try{const body=await response.json();if(typeof body.error==='string')message=body.error;}catch{}throw new Error(message);}
 const value=await response.json();if(value.symbol!==symbol.toUpperCase()||value.type!==type||!Array.isArray(value.points)||!value.points.every((point:PaperHistoryPoint)=>typeof point.observedAt==='string'&&Number.isFinite(Date.parse(point.observedAt))&&[point.open,point.high,point.low,point.close].every(price=>typeof price==='number'&&Number.isFinite(price)&&price>0)&&(point.volume===null||typeof point.volume==='number'&&Number.isFinite(point.volume)&&point.volume>=0)))throw new Error('The market history provider returned invalid data.');
 return value as {symbol:string;type:PaperMarketType;interval:string;points:PaperHistoryPoint[];source:string;quoteType:'historical-reference-only'};
}
export async function getPaperMarketQuote(symbol:string,signal?:AbortSignal,type:PaperMarketType='equity'):Promise<PaperMarketQuote>{
 const response=await fetch(`/api/market-quotes?type=${type}&symbol=${encodeURIComponent(symbol)}`,{signal,headers:{Accept:'application/json'}});
 if(!response.ok){let message='A current reference quote is unavailable.';try{const body=await response.json();if(typeof body.error==='string')message=body.error;}catch{}throw new Error(message);}
 const value=await response.json();if(value.symbol!==symbol.toUpperCase()||value.market!==type||typeof value.price!=='number'||!Number.isFinite(value.price)||value.price<=0||typeof value.observedAt!=='string'||!Number.isFinite(Date.parse(value.observedAt)))throw new Error('The market quote provider returned an invalid quote.');
 return value as PaperMarketQuote;
}
