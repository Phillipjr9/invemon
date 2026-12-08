import { timingSafeEqual } from 'node:crypto';
import { db, headers, HttpError, fail } from '../core.mjs';
import { dispatchNotifications } from '../notifications.mjs';
export default async function handler(req,res) {
 headers(res);
 try {
  if(!['GET','POST'].includes(req.method))throw new HttpError(405,'Method not allowed.');
  const secret=process.env.CRON_SECRET;
  if(!secret || secret.length<32)throw new HttpError(503,'Email retry worker is not configured.');
  const expected=Buffer.from(`Bearer ${secret}`),actual=Buffer.from(String(req.headers.authorization||''));
  if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new HttpError(401,'Unauthorized.');
  // Only authenticated worker invocations are counted. Monitoring must never
  // turn an already completed send into a failed response or leak provider data.
  const record=async(outcome,result={})=>{try{
   const sql=db();await sql`INSERT INTO email_worker_status(singleton,completed_at,outcome,accepted,failed,skipped)
    VALUES(true,clock_timestamp(),${outcome},${result.accepted??null},${result.failed??null},${result.skipped??null})
    ON CONFLICT(singleton) DO UPDATE SET completed_at=EXCLUDED.completed_at,outcome=EXCLUDED.outcome,accepted=EXCLUDED.accepted,failed=EXCLUDED.failed,skipped=EXCLUDED.skipped
    WHERE email_worker_status.completed_at<=EXCLUDED.completed_at`;
   }catch{console.error('Email worker status unavailable');}};
  let result;try{result=await dispatchNotifications();}catch(error){await record('error');throw error;}
  await record(result.configured?'completed':'not_configured',result);
  return res.status(200).json(result);
 }catch(error){return fail(res,error);}
}
