import {requireCurrentPolicy} from '../legal.mjs';
import {productionCredentialsConfigured} from '../nowpayments-production.mjs';
import {headers,guard,session,body,rateLimit,db,HttpError,fail} from '../core.mjs';
import {requireFundingAdmin,updateBankInstructions,createProductionInvoice,liveDepositsEnabled} from '../funding.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','POST']);const user=await session(req),sql=db();
  if(req.method==='GET'){
   const before=new URL(req.url||'/api/funding','https://internal.invalid').searchParams.get('before');
   if(before!==null&&!uuid.test(before))throw new HttpError(400,'Invalid funding cursor.');
   const rows=await sql`SELECT id,environment,amount_usd,status,provider_status,reconciliation_status,(credited_journal_id IS NOT NULL) AS credited,created_at FROM funding_requests WHERE user_id=${user.id} AND environment='production' AND (${before}::uuid IS NULL OR (created_at,id)<(SELECT c.created_at,c.id FROM funding_requests c WHERE c.id=${before}::uuid AND c.user_id=${user.id} AND c.environment='production')) ORDER BY created_at DESC,id DESC LIMIT 31`;
   const requests=rows.slice(0,30);
   return res.status(200).json({environment:'production',liveEnabled:liveDepositsEnabled(),configured:productionCredentialsConfigured(),requests,nextCursor:rows.length>30?requests.at(-1).id:null});
  }
  await rateLimit(req,`funding-${user.id}`,10);const input=body(req);
  if(input.action==='bank-status'){requireFundingAdmin(user);const rows=await sql`SELECT revision,instructions,created_at FROM bank_instruction_versions ORDER BY revision DESC LIMIT 1`;return res.status(200).json({bank:rows[0]||null,published:false});}
  if(input.action==='bank-update')return res.status(200).json(await updateBankInstructions(user,input));
  if(input.action==='create-invoice'){
   if(typeof input.amount!=='string')throw new HttpError(400,'Enter a USD deposit amount.');
   await requireCurrentPolicy(sql,user.id);
   return res.status(200).json(await createProductionInvoice(user,input.amount));
  }
  throw new HttpError(400,'Unsupported funding action.');
 }catch(error){return fail(res,error);}
}
