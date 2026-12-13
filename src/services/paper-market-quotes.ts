export type PaperMarketQuote={symbol:string;price:number;observedAt:string;marketOpen:boolean;source:string;quoteType:'reference-only'};
export async function getPaperMarketQuote(symbol:string,signal?:AbortSignal):Promise<PaperMarketQuote>{
 const response=await fetch(`/api/market-quotes?symbol=${encodeURIComponent(symbol)}`,{signal,headers:{Accept:'application/json'}});
 if(!response.ok){let message='A current reference quote is unavailable.';try{const body=await response.json();if(typeof body.error==='string')message=body.error;}catch{}throw new Error(message);}
 const value=await response.json();if(value.symbol!==symbol.toUpperCase()||typeof value.price!=='number'||!Number.isFinite(value.price)||value.price<=0||typeof value.observedAt!=='string'||!Number.isFinite(Date.parse(value.observedAt)))throw new Error('The market quote provider returned an invalid quote.');
 return value as PaperMarketQuote;
}
