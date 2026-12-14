export const EQUITIES={VTI:'AMEX',VOO:'AMEX',QQQ:'NASDAQ',SCHD:'AMEX',AAPL:'NASDAQ',MSFT:'NASDAQ',NVDA:'NASDAQ',AMZN:'NASDAQ',META:'NASDAQ',GOOGL:'NASDAQ',JPM:'NYSE',TSLA:'NASDAQ',ASML:'NASDAQ',SAP:'NYSE',AZN:'NASDAQ',BHP:'NYSE',TM:'NYSE',BND:'NASDAQ',TLT:'NASDAQ'};
export const FOREX=new Set(['EUR/USD','GBP/USD','USD/JPY','USD/CHF','USD/CAD','AUD/USD','NZD/USD','USD/CNY','USD/MXN','USD/INR','USD/SGD','USD/HKD']);
export const CRYPTO=new Map([['BTC','BTC/USD'],['ETH','ETH/USD'],['SOL','SOL/USD'],['XRP','XRP/USD'],['ADA','ADA/USD'],['DOGE','DOGE/USD'],['LTC','LTC/USD'],['LINK','LINK/USD'],['AVAX','AVAX/USD'],['DOT','DOT/USD'],['BNB','BNB/USD'],['USDT','USDT/USD'],['USDC','USDC/USD']]);
export function resolveMarketInstrument(type,symbol){
 const normalized=String(symbol||'').trim().toUpperCase();
 if(type==='equity'&&Object.hasOwn(EQUITIES,normalized))return{symbol:normalized,providerSymbol:normalized,exchange:EQUITIES[normalized]};
 if(type==='forex'&&FOREX.has(normalized))return{symbol:normalized,providerSymbol:normalized,exchange:null};
 if(type==='crypto'&&CRYPTO.has(normalized))return{symbol:normalized,providerSymbol:CRYPTO.get(normalized),exchange:null};
 return null;
}
