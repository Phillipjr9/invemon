import {db,headers,guard,session,body,HttpError,fail,rateLimit} from '../core.mjs';

const validAccount=value=>{
 if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||!Number.isSafeInteger(value.startingCashCents)||value.startingCashCents!==1_000_000||!Number.isSafeInteger(value.cashCents)||value.cashCents<0||!value.positions||typeof value.positions!=='object'||Array.isArray(value.positions)||Object.keys(value.positions).length>100||!Array.isArray(value.trades)||value.trades.length>100)return false;
 for(const [key,position] of Object.entries(value.positions)){
  if(!position||typeof position!=='object'||!position.instrument||typeof position.instrument.symbol!=='string'||position.instrument.symbol.length>24||!['crypto','stock','etf','bondFund','forex'].includes(position.instrument.kind)||!Number.isSafeInteger(position.quantityMicros)||position.quantityMicros<=0||!Number.isSafeInteger(position.costBasisCents)||position.costBasisCents<0||key!==`${position.instrument.kind}:${position.instrument.symbol.toUpperCase()}`)return false;
 }
 return value.trades.every(trade=>trade&&typeof trade.id==='string'&&trade.id.length<=80&&['buy','sell'].includes(trade.side)&&trade.instrument&&typeof trade.instrument.symbol==='string'&&trade.instrument.symbol.length<=24&&['crypto','stock','etf','bondFund','forex'].includes(trade.instrument.kind)&&Number.isSafeInteger(trade.quantityMicros)&&trade.quantityMicros>0&&Number.isFinite(trade.price)&&trade.price>0&&Number.isSafeInteger(trade.notionalCents)&&trade.notionalCents>0&&typeof trade.executedAt==='string'&&Number.isFinite(Date.parse(trade.executedAt)));
};
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','PUT']);const user=await session(req);await rateLimit(req,`paper-account-${user.id}`,120);
  if(req.method==='GET'){
   const rows=await db()`SELECT revision,account,updated_at FROM paper_trading_accounts WHERE user_id=${user.id}`;
   return res.status(200).json({paperAccount:rows[0]||null});
  }
  const input=body(req,128_000);
  if(!Number.isInteger(input.revision)||input.revision<0||!validAccount(input.account))throw new HttpError(400,'Invalid paper account.');
  const rows=input.revision===0
   ? await db()`INSERT INTO paper_trading_accounts(user_id,account) VALUES (${user.id},${JSON.stringify(input.account)}::jsonb) ON CONFLICT(user_id) DO NOTHING RETURNING revision,account,updated_at`
   : await db()`UPDATE paper_trading_accounts SET account=${JSON.stringify(input.account)}::jsonb,revision=revision+1,updated_at=now() WHERE user_id=${user.id} AND revision=${input.revision} RETURNING revision,account,updated_at`;
  if(!rows[0])throw new HttpError(409,'Paper account changed on another device. Refresh the cloud account before trying again.');
  return res.status(200).json({paperAccount:rows[0]});
 }catch(error){return fail(res,error);}
}
