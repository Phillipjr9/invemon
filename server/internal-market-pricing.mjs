const MAX_UNITS=10n**78n;
const UINT=/^(0|[1-9][0-9]{0,77})$/;
const PRICE_SCALE=100000000n;
function integer(value,label){
 if(typeof value!=='string'||!UINT.test(value))throw new TypeError(`${label} must be a nonnegative integer string`);
 const parsed=BigInt(value);if(parsed>=MAX_UNITS)throw new RangeError(`${label} is too large`);return parsed;
}
function pow10(decimals,label){
 if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new RangeError(`${label} precision is invalid`);
 return 10n**BigInt(decimals);
}
/**
 * Calculate a market-referenced internal quote using integer arithmetic only.
 * This function deliberately does not authorize or settle a trade: callers must
 * verify price freshness, account funds, matched orders/treasury inventory, and
 * atomically reserve both sides before accepting.
 */
export function calculateInternalMarketQuote({sourceUnits,sourceDecimals,targetDecimals,sourcePriceUnits,targetPriceUnits,feeBps,now=Date.now(),sourceUpdatedAt,targetUpdatedAt,maxAgeMs=300000}){
 const amount=integer(sourceUnits,'Source amount');
 const sourcePrice=integer(sourcePriceUnits,'Source price');
 const targetPrice=integer(targetPriceUnits,'Target price');
 if(amount===0n||sourcePrice===0n||targetPrice===0n)throw new RangeError('Amount and market prices must be positive');
 if(!Number.isInteger(feeBps)||feeBps<0||feeBps>1000)throw new RangeError('Fee basis points are invalid');
 if(!Number.isFinite(now)||!Number.isFinite(maxAgeMs)||maxAgeMs<0)throw new RangeError('Quote clock is invalid');
 const sourceTime=Date.parse(sourceUpdatedAt),targetTime=Date.parse(targetUpdatedAt);
 for(const timestamp of [sourceTime,targetTime])if(!Number.isFinite(timestamp)||timestamp>now+60000||now-timestamp>maxAgeMs)throw new RangeError('Market reference is stale or invalid');
 const sourceScale=pow10(sourceDecimals,'Source'),targetScale=pow10(targetDecimals,'Target');
 const fee=(amount*BigInt(feeBps)+9999n)/10000n;
 const receive=amount*sourcePrice*targetScale/(sourceScale*targetPrice);
 if(receive<=0n||receive>=MAX_UNITS)throw new RangeError('Calculated receiving amount is outside supported precision');
 return {source_units:amount.toString(),fee_units:fee.toString(),total_debit_units:(amount+fee).toString(),target_units:receive.toString(),reference_price_scale:PRICE_SCALE.toString(),source_price_units:sourcePrice.toString(),target_price_units:targetPrice.toString(),source_price_as_of:new Date(sourceTime).toISOString(),target_price_as_of:new Date(targetTime).toISOString()};
}
