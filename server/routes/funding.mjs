import {requireCurrentPolicy} from '../legal.mjs';
import {productionCredentialsConfigured} from '../nowpayments-production.mjs';
import {headers,guard,session,body,rateLimit,db,HttpError,fail,randomUUID} from '../core.mjs';
import {validateBankProof,encryptBankProof} from '../bank-transfer-proof.mjs';
import {queueAdminPaymentAlert} from '../admin-payment-alerts.mjs';
import {attemptUserNotifications} from '../notifications.mjs';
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
   const transfers=await sql`SELECT id,method,amount_usd::text,transfer_date,bank_reference,proof_name,status,admin_note,confirmed_at,credited_at,created_at FROM bank_transfer_submissions WHERE user_id=${user.id} ORDER BY created_at DESC,id DESC LIMIT 30`;
   return res.status(200).json({environment:'production',liveEnabled:liveDepositsEnabled(),configured:productionCredentialsConfigured(),requests,transfers,nextCursor:rows.length>30?requests.at(-1).id:null});
  }
  await rateLimit(req,`funding-${user.id}`,10);const input=body(req,3_000_000);
  if(input.action==='submit-bank-transfer'){
   if(!['ach','wire'].includes(input.method))throw new HttpError(400,'Choose ACH or domestic wire.');
   if(typeof input.amount!=='string'||!/^(?:0|[1-9][0-9]{0,9})(?:\\.[0-9]{1,2})?$/.test(input.amount))throw new HttpError(400,'Enter a valid USD amount.');
   const amount=Number(input.amount);if(!Number.isFinite(amount)||amount<=0||amount>1000000)throw new HttpError(400,'Enter an amount between $0.01 and $1,000,000.00.');
   const transferDate=typeof input.transferDate==='string'?new Date(`${input.transferDate}T00:00:00Z`):null;
   if(!transferDate||Number.isNaN(transferDate.getTime())||transferDate.toISOString().slice(0,10)!==input.transferDate||input.transferDate>new Date().toISOString().slice(0,10))throw new HttpError(400,'Enter a valid transfer date no later than today.');
   if(typeof input.reference!=='string'||input.reference.trim().length<1||input.reference.trim().length>120||/[\\u0000-\\u001f\\u007f]/.test(input.reference))throw new HttpError(400,'Enter the bank confirmation reference.');
   const proof=validateBankProof(input.proof),encrypted=encryptBankProof(proof.bytes),id=randomUUID();
   await sql`INSERT INTO bank_transfer_submissions(id,user_id,method,amount_usd,transfer_date,bank_reference,proof_mime,proof_name,proof_nonce,proof_tag,proof_ciphertext) VALUES(${id},${user.id},${input.method},${amount.toFixed(2)},${input.transferDate},${input.reference.trim()},${proof.mime},${proof.name},${encrypted.nonce},${encrypted.tag},${encrypted.ciphertext})`;
   const admins=await queueAdminPaymentAlert(sql,{eventId:id,method:input.method,amount:`$${amount.toFixed(2)}`,reference:id,status:'Proof submitted; admin review required'});
   await Promise.all(admins.map(adminId=>attemptUserNotifications(adminId)));
   return res.status(201).json({id,status:'submitted'});
  }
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
