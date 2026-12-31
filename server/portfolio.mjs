// Read-only indicative valuation. Never used to authorize a financial operation.
export const portfolioMarkets={
 'BTC:BITCOIN':['Bitcoin','btc-bitcoin'],
 'ETH:ETHEREUM':['Ethereum','eth-ethereum'],'ETH:BASE':['Ethereum','eth-ethereum'],'ETH:ARBITRUM':['Ethereum','eth-ethereum'],
 'SOL:SOLANA':['Solana','sol-solana'],'XRP:XRP':['XRP','xrp-xrp'],
 'USDC:ETHEREUM':['USD Coin','usdc-usd-coin'],'USDC:BASE':['USD Coin','usdc-usd-coin'],'USDC:POLYGON':['USD Coin','usdc-usd-coin'],
 'USDT:ETHEREUM':['Tether','usdt-tether'],'USDT:TRON':['Tether','usdt-tether']
};
const cache=new Map(),inflight=new Map();
export async function marketQuote(id,now=Date.now()){
 const prior=cache.get(id);if(prior&&now>=prior.fetchedAt&&now-prior.fetchedAt<15000&&prior.updatedAt<=now+60000&&now-prior.updatedAt<=900000)return prior;
 if(inflight.has(id))return inflight.get(id);
 const pending=(async()=>{try{
  const response=await fetch(`https://api.coinpaprika.com/v1/tickers/${id}`,{signal:AbortSignal.timeout(5000),redirect:'error',headers:{Accept:'application/json'}});
  if(!response.ok)return null;const data=await response.json(),price=data.quotes?.USD?.price,updatedAt=Date.parse(data.last_updated);
  if(data.id!==id||typeof price!=='number'||!Number.isFinite(price)||price<=0||price>=1e12||!Number.isFinite(updatedAt)||updatedAt>now+60000||now-updatedAt>900000)return null;
  const fixed=price.toFixed(8);if(!/^\d+\.\d{8}$/.test(fixed)||BigInt(fixed.replace('.',''))===0n)return null;
  const result={priceUnits:fixed.replace('.',''),updatedAt,fetchedAt:now};cache.set(id,result);return result;
 }catch{return null;}finally{inflight.delete(id);}})();inflight.set(id,pending);return pending;
}
export async function readPortfolio(sql,userId){
 const rows=await sql`SELECT b.asset,b.total_units,b.reserved_units,b.available_units,a.decimals FROM ledger_spendable_balances b JOIN ledger_assets a ON a.code=b.asset WHERE b.user_id=${userId} AND b.kind='customer_liability' ORDER BY b.asset`;
 // Pending promotional rewards are already excluded from available_units; surface
 // their USD amount separately so the portfolio shows the hold explicitly.
 const lockedRows=await sql`SELECT c.asset,sum(c.units)::text AS units FROM promotion_reward_credits c JOIN promotion_rewards r ON r.id=c.reward_id LEFT JOIN promotion_decisions d ON d.reward_id=r.id LEFT JOIN promotion_reward_reversals v ON v.reward_id=r.id WHERE c.user_id=${userId} AND d.reward_id IS NULL AND v.reward_id IS NULL GROUP BY c.asset`;
 const lockedBonuses=new Map(lockedRows.map(r=>[r.asset,r.units]));
 const asOf=new Date().toISOString();
 const marketIdFor=asset=>portfolioMarkets[asset]?.[1]||(asset.startsWith('CP:')?asset.slice(3).toLowerCase():null);
 const needed=[...new Set(rows.filter(r=>BigInt(r.total_units)!==0n&&marketIdFor(r.asset)).map(r=>marketIdFor(r.asset)))];
 const quotes=new Map(await Promise.all(needed.map(async id=>[id,await marketQuote(id)])));
 const holdings=rows.map(r=>{
  const cash=(r.asset==='USD'||r.asset==='USD:BANK')&&r.decimals===2,market=portfolioMarkets[r.asset],marketId=marketIdFor(r.asset),quote=marketId?quotes.get(marketId):null,zero=BigInt(r.total_units)===0n;
  const priceUnits=cash?'100000000':quote?.priceUnits||null;
  const valueUnits=zero?'0':priceUnits!==null?(BigInt(r.total_units)*BigInt(priceUnits)/10n**BigInt(r.decimals)).toString():null;
  const lockedUnits=cash?lockedBonuses.get(r.asset)??'0':null;
  const heldUnits=BigInt(r.reserved_units)+(lockedUnits?BigInt(lockedUnits):0n);
  return {asset:r.asset,name:cash?'US dollar balance':market?.[0]||marketId||r.asset.split(':')[0],units:r.total_units,reservedUnits:heldUnits.toString(),lockedUnits,unreservedUnits:r.available_units,decimals:r.decimals,
   priceUnits,valueUnits,priceAsOf:quote?new Date(quote.updatedAt).toISOString():null,valuation:cash?'recorded_usd':quote?'market_estimate':zero?'zero_balance':'unavailable'};
 });
 const unvalued=holdings.filter(r=>BigInt(r.units)!==0n&&r.valueUnits===null).map(r=>r.asset);
 const supportedValueUnits=holdings.reduce((sum,r)=>sum+BigInt(r.valueUnits||'0'),0n).toString();
 return {holdings,asOf,currency:'USD',valueDecimals:8,supportedValueUnits,totalValueUnits:unvalued.length?null:supportedValueUnits,unvaluedAssets:unvalued,
  pricingSource:'CoinPaprika for supported crypto assets; recorded USD at face value',maxPriceAgeSeconds:900,costBasisAvailable:false,
  notice:'Indicative market estimates, not executable quotes, proof of custody, cash availability or guaranteed proceeds. Stablecoins use market prices, not a promised dollar peg. Cost basis and investment returns are not available.'};
}
