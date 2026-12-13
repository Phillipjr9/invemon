import {timingSafeEqual} from 'node:crypto';
import {db,headers,HttpError,fail} from '../core.mjs';
import {POLICY_VERSION,POLICY_DIGEST} from '../legal.mjs';
export default async function handler(req,res){
 headers(res);
 try{
  if(req.method!=='GET')throw new HttpError(405,'Method not allowed.');
  const secret=process.env.CRON_SECRET;if(!secret||secret.length<32||process.env.VERCEL_ENV==='preview')throw new HttpError(503,'Recurring purchase scheduler is not configured for this deployment.');
  const expected=Buffer.from(`Bearer ${secret}`),actual=Buffer.from(String(req.headers.authorization||''));
  if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new HttpError(401,'Unauthorized.');
  const enabled=process.env.INTERNAL_TRADING_ENABLED==='true';
  if(!enabled)return res.status(200).json({processed:0,results:[],enabled:false});
  const results=await db()`SELECT * FROM run_due_recurring_buys(true,10,${POLICY_VERSION},${POLICY_DIGEST})`;
  return res.status(200).json({processed:results.length,results,enabled:true});
 }catch(error){return fail(res,error);}
}
