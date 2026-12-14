import {db,headers,guard,session,body,HttpError,fail,rateLimit,randomUUID} from '../core.mjs';
import {decimalToUnits} from '../ledger.mjs';
import {marketQuote} from '../portfolio.mjs';
import {marketAssets,resolveMarketAsset,providerIdForAsset} from '../internal-crypto-assets.mjs';
import {calculateInternalMarketQuote} from '../internal-market-pricing.mjs';
import {requireCurrentPolicy} from '../legal.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','POST']);const user=await session(req),sql=db();await rateLimit(req,`orders-${user.id}`,req.method==='GET'?120:20);
  if(req.method==='GET'){
   const orders=await sql`SELECT o.id,o.created_at,q.operation,q.source_asset,q.source_units::text,q.fee_units::text,a.decimals AS source_decimals,q.target_symbol,q.target_units::text,q.target_decimals,
    CASE WHEN EXISTS(SELECT 1 FROM execution_order_events e WHERE e.order_id=o.id AND e.state='cancelled') THEN 'cancelled' WHEN EXISTS(SELECT 1 FROM execution_settlements s WHERE s.order_id=o.id AND s.outcome='filled') THEN 'settled_filled' WHEN EXISTS(SELECT 1 FROM execution_settlements s WHERE s.order_id=o.id AND s.outcome='cancelled_partial') THEN 'settled_partial' WHEN EXISTS(SELECT 1 FROM execution_fills f WHERE f.order_id=o.id) THEN 'fills_pending_settlement' WHEN EXISTS(SELECT 1 FROM execution_dispatch_events d WHERE d.order_id=o.id AND d.state='submitted') THEN 'submitted' WHEN EXISTS(SELECT 1 FROM execution_dispatch_events d WHERE d.order_id=o.id AND d.state='uncertain') THEN 'uncertain' WHEN EXISTS(SELECT 1 FROM execution_dispatches d WHERE d.order_id=o.id) THEN 'dispatch_pending' ELSE 'queued' END AS state
    FROM execution_orders o JOIN execution_quotes q ON q.id=o.quote_id JOIN ledger_assets a ON a.code=q.source_asset WHERE o.user_id=${user.id} ORDER BY o.created_at DESC,o.id DESC LIMIT 100`;
   const accounts=await sql`SELECT b.asset,b.available_units,a.decimals FROM ledger_spendable_balances b JOIN ledger_assets a ON a.code=b.asset WHERE b.user_id=${user.id} ORDER BY b.asset`;
   const cashAssets=await sql`SELECT code,decimals FROM ledger_assets WHERE code=ANY(${['USD','USD:BANK']}::text[])`;
   const assets=[...(await marketAssets(sql)),...cashAssets.map(asset=>({...asset,name:'US dollar',symbol:'USD',active:true}))];
   const offers=await sql`SELECT o.id,o.give_asset,o.give_units::text,o.want_asset,o.min_want_units::text,o.state,o.created_at,g.decimals AS give_decimals,w.decimals AS want_decimals FROM internal_market_offers o JOIN ledger_assets g ON g.code=o.give_asset JOIN ledger_assets w ON w.code=o.want_asset WHERE o.user_id=${user.id} ORDER BY o.created_at DESC,o.id DESC LIMIT 100`;
   const [control]=await sql`SELECT paused FROM incident_controls WHERE feature='internal_trading'`;
   const executionEnabled=process.env.INTERNAL_MARKET_TRADING_ENABLED==='true'&&!!control&&!control.paused;
   return res.status(200).json({orders,accounts,assets,offers,executionEnabled,quoteEnabled:true,limit:100,notice:executionEnabled?'Confirmed market orders match an explicitly placed customer offer first, then use available treasury inventory.':'Reference quotes are available for mapped assets. Order acceptance is disabled until internal execution is enabled.'});
  }
  const input=body(req);
  if(!['quote','accept','cancel','offer','cancel_offer'].includes(input.action))throw new HttpError(400,'Unsupported order action.');
  if(input.action==='offer'){
   if(!user.email_verified_at||!user.mfa_secret||!user.mfa_verified)throw new HttpError(403,'Verified email and an MFA-verified session are required.');
   if(process.env.INTERNAL_MARKET_TRADING_ENABLED!=='true')throw new HttpError(503,'Internal customer offers are not enabled; no funds were reserved.');
   const [offerControl]=await sql`SELECT paused FROM incident_controls WHERE feature='internal_trading'`;
   if(!offerControl||offerControl.paused)throw new HttpError(503,'Internal trading is paused; no funds were reserved.');
   await requireCurrentPolicy(sql,user.id);
   if(typeof input.giveAsset!=='string'||typeof input.wantAsset!=='string'||input.giveAsset===input.wantAsset||typeof input.amount!=='string'||typeof input.minReceiveAmount!=='string'||typeof input.requestKey!=='string'||!uuid.test(input.requestKey))throw new HttpError(400,'Provide distinct assets, exact amounts, and a valid request key for your offer.');
   const giveCash=['USD','USD:BANK'].includes(input.giveAsset),wantCash=['USD','USD:BANK'].includes(input.wantAsset);
   const [give,want]=await Promise.all([giveCash?sql`SELECT code,decimals FROM ledger_assets WHERE code=${input.giveAsset}`.then(rows=>rows[0]||null):resolveMarketAsset(sql,input.giveAsset),wantCash?sql`SELECT code,decimals FROM ledger_assets WHERE code=${input.wantAsset}`.then(rows=>rows[0]||null):resolveMarketAsset(sql,input.wantAsset)]);
   if(!give||!want)throw new HttpError(400,'Offers require two active assets from the internal crypto directory or a recorded USD asset.');
   let giveUnits,minWantUnits;try{giveUnits=decimalToUnits(input.amount,give.decimals);minWantUnits=decimalToUnits(input.minReceiveAmount,want.decimals);}catch{throw new HttpError(400,'Offer amounts exceed the selected asset precision.');}
   if(BigInt(giveUnits)<=0n||BigInt(minWantUnits)<=0n)throw new HttpError(400,'Offer amounts must be positive.');
   const rows=await sql`SELECT create_internal_market_offer(${randomUUID()}::uuid,${user.id}::uuid,${give.code},${giveUnits},${want.code},${minWantUnits},${input.requestKey}::uuid) AS id`;
   return res.status(201).json({offerId:rows[0].id,state:'open'});
  }
  if(input.action==='cancel_offer'){
   if(typeof input.offerId!=='string'||!uuid.test(input.offerId))throw new HttpError(400,'Invalid offer ID.');
   if(!user.email_verified_at||!user.mfa_secret||!user.mfa_verified)throw new HttpError(403,'Verified email and an MFA-verified session are required.');
   await requireCurrentPolicy(sql,user.id);
   await sql`SELECT cancel_internal_market_offer(${input.offerId}::uuid,${user.id}::uuid)`;
   return res.status(200).json({cancelled:true});
  }
  if(input.action==='quote'){
   if(!['crypto_buy','crypto_sell','crypto_swap','stock_buy'].includes(input.operation)||typeof input.sourceAsset!=='string'||input.sourceAsset.length>80||typeof input.targetSymbol!=='string'||!/^[A-Z0-9][A-Z0-9:._-]{0,79}$/.test(input.targetSymbol)||typeof input.amount!=='string'||!/^\d{1,48}(\.\d{1,30})?$/.test(input.amount)||!/[1-9]/.test(input.amount))throw new HttpError(400,'Provide an operation, source asset, destination symbol and positive decimal amount.');
   const targetAsset=input.targetSymbol;
   if(targetAsset===input.sourceAsset)throw new HttpError(400,'Choose two different assets.');
   const isCash=asset=>asset==='USD'||asset==='USD:BANK';
   if(input.operation==='crypto_buy'&&(!isCash(input.sourceAsset)||isCash(targetAsset)))throw new HttpError(400,'A crypto purchase must use a USD source and crypto destination.');
   if(input.operation==='crypto_sell'&&(isCash(input.sourceAsset)||!isCash(targetAsset)))throw new HttpError(400,'A crypto sale must use crypto source and USD destination.');
   if(input.operation==='crypto_swap'&&(isCash(input.sourceAsset)||isCash(targetAsset)))throw new HttpError(400,'A crypto swap must use crypto assets on both sides.');
   if(input.operation==='stock_buy')throw new HttpError(400,'Stock execution is not available.');
   const sourceCash=isCash(input.sourceAsset),targetCash=isCash(targetAsset);
   const [source,target]=await Promise.all([sourceCash?sql`SELECT code,decimals FROM ledger_assets WHERE code=${input.sourceAsset}`.then(rows=>rows[0]||null):resolveMarketAsset(sql,input.sourceAsset),targetCash?sql`SELECT code,decimals FROM ledger_assets WHERE code=${targetAsset}`.then(rows=>rows[0]||null):resolveMarketAsset(sql,targetAsset)]);
   if(!source||!target)throw new HttpError(400,'One or more assets are not available in the active crypto directory or account ledger.');
   const account=await sql`SELECT id FROM ledger_accounts WHERE user_id=${user.id} AND asset=${source.code} AND kind='customer_liability'`;
   if(!account.length)throw new HttpError(400,'No recorded source balance is available for this asset.');
   let units;try{units=decimalToUnits(input.amount,source.decimals);}catch{throw new HttpError(400,'Enter a positive amount using the source asset precision.');}
   if(BigInt(units)<=0n)throw new HttpError(400,'Enter a positive amount.');
   const priceFor=async asset=>{
    if(isCash(asset))return {priceUnits:'100000000',updatedAt:Date.now()};
    const marketId=providerIdForAsset(asset);if(!marketId)throw new HttpError(503,'A market reference is not mapped for this ledger asset; no quote or order was created.');
    const quote=await marketQuote(marketId);if(!quote)throw new HttpError(503,'A fresh market reference is unavailable; no quote or order was created.');
    return quote;
   };
   const [sourcePrice,targetPrice]=await Promise.all([priceFor(source.code),priceFor(target.code)]);
   const feeRaw=process.env.INTERNAL_MARKET_FEE_BPS?.trim()||'0';
   if(!/^\d{1,4}$/.test(feeRaw)||Number(feeRaw)>1000)throw new HttpError(503,'Internal market fee configuration is invalid.');
   let calculated;try{calculated=calculateInternalMarketQuote({sourceUnits:units,sourceDecimals:source.decimals,targetDecimals:target.decimals,sourcePriceUnits:sourcePrice.priceUnits,targetPriceUnits:targetPrice.priceUnits,feeBps:Number(feeRaw),sourceUpdatedAt:new Date(sourcePrice.updatedAt).toISOString(),targetUpdatedAt:new Date(targetPrice.updatedAt).toISOString()});}catch(error){throw new HttpError(503,error instanceof Error?error.message:'A valid reference quote is unavailable.');}
   const spendable=await sql`SELECT available_units::text FROM ledger_spendable_balances WHERE id=${account[0].id}::uuid`;
   if(!spendable.length||BigInt(spendable[0].available_units)<BigInt(calculated.total_debit_units))throw new HttpError(400,'Available source balance is too low for this amount and fee.');
   const [liquidity]=await sql`SELECT
    EXISTS(SELECT 1 FROM ledger_accounts a JOIN ledger_account_balances b ON b.id=a.id WHERE a.kind='custody' AND a.user_id IS NULL AND a.asset=${target.code} AND b.debit_units::numeric>=${calculated.target_units}::numeric)
    OR EXISTS(SELECT 1 FROM internal_market_offers o WHERE o.state='open' AND o.user_id<>${user.id} AND o.give_asset=${target.code} AND o.want_asset=${source.code} AND o.give_units=${calculated.target_units}::numeric AND o.min_want_units<=${calculated.source_units}::numeric) AS available,
    (${calculated.fee_units}::numeric=0 OR EXISTS(SELECT 1 FROM ledger_accounts f WHERE f.kind='fee' AND f.user_id IS NULL AND f.asset=${source.code})) AS fee_ready`;
   const [control]=await sql`SELECT paused FROM incident_controls WHERE feature='internal_trading'`;
   const executable=process.env.INTERNAL_MARKET_TRADING_ENABLED==='true'&&!!control&&!control.paused&&liquidity.available&&liquidity.fee_ready;
   const id=randomUUID(),expiresAt=new Date(Date.now()+30000).toISOString();
   await sql`INSERT INTO execution_quotes(id,user_id,operation,source_account_id,source_asset,source_units,target_symbol,target_units,target_decimals,fee_units,provider,provider_quote_ref,expires_at,market_provider,source_price_units,target_price_units,source_price_as_of,target_price_as_of)
    VALUES(${id}::uuid,${user.id}::uuid,${input.operation},${account[0].id}::uuid,${source.code},${calculated.source_units}::numeric,${target.code},${calculated.target_units}::numeric,${target.decimals},${calculated.fee_units}::numeric,'internal_market',${id},${expiresAt}::timestamptz,'coinpaprika',${calculated.source_price_units}::numeric,${calculated.target_price_units}::numeric,${calculated.source_price_as_of}::timestamptz,${calculated.target_price_as_of}::timestamptz)`;
   return res.status(201).json({quote:{id,operation:input.operation,source_asset:source.code,source_units:calculated.source_units,source_decimals:source.decimals,fee_units:calculated.fee_units,target_symbol:target.code,target_units:calculated.target_units,target_decimals:target.decimals,expires_at:expiresAt,market_provider:'CoinPaprika',source_price_as_of:calculated.source_price_as_of,target_price_as_of:calculated.target_price_as_of,executable}});
  }
  if(input.action==='accept'){
   if(typeof input.quoteId!=='string'||!uuid.test(input.quoteId))throw new HttpError(400,'Invalid quote ID.');
   if(!user.email_verified_at||!user.mfa_secret||!user.mfa_verified)throw new HttpError(403,'Verified email and an MFA-verified session are required.');
   if(process.env.INTERNAL_MARKET_TRADING_ENABLED!=='true')throw new HttpError(503,'Internal market execution is not enabled; no order was placed.');
   await requireCurrentPolicy(sql,user.id);
   const [control]=await sql`SELECT paused FROM incident_controls WHERE feature='internal_trading'`;
   if(!control||control.paused)throw new HttpError(503,'Internal market execution is temporarily paused; no order was placed.');
   const rows=await sql`SELECT accept_internal_market_quote(${randomUUID()}::uuid,${user.id}::uuid,${input.quoteId}::uuid,${input.quoteId}::uuid) AS journal_id`;
   return res.status(200).json({settled:true,internal:true,externalTransfer:false,journalId:rows[0].journal_id});
  }
  if(typeof input.id!=='string'||!uuid.test(input.id))throw new HttpError(400,'Invalid order ID.');
  if(!user.email_verified_at||!user.mfa_secret||!user.mfa_verified)throw new HttpError(403,'Verified email and an MFA-verified session are required.');
  await sql`SELECT cancel_execution_order(${input.id}::uuid,${user.id}::uuid)`;
  return res.status(200).json({cancelled:true});
 }catch(error){
  if(error.code==='P0002')return fail(res,new HttpError(404,'Order not found.'));
  if(error.code==='40001')return fail(res,new HttpError(409,'Order state changed. Refresh before cancelling.'));
  if(error.code==='22023')return fail(res,new HttpError(409,'The internal market operation could not complete because funds, inventory, or offer terms changed. No trade was recorded.'));
  return fail(res,error);
 }
}
