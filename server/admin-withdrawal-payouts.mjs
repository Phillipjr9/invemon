import {demoAsset,demoConfig,demoInstructions,verifyDemoReceipt} from './demo-token.mjs';
import {HttpError} from './core.mjs';
import {requireAdmin} from './admin-roles.mjs';
import {decryptDestination,destinationEncryptionConfigured} from './withdrawals.mjs';
import {attemptUserNotifications} from './notifications.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function manualPayout(sql,user,input){
 requireAdmin(user,{superOnly:true});
 const outcome=['record-completed','record-failed','record-refund'].includes(input.operation);
 if(outcome ? process.env.MANUAL_WITHDRAWAL_OUTCOMES_ENABLED!=='true' : process.env.MANUAL_WITHDRAWAL_PAYOUTS_ENABLED!=='true')throw new HttpError(503,'This withdrawal operation is not enabled.');
 if(typeof input.id!=='string'||!uuid.test(input.id))throw new HttpError(400,'Invalid withdrawal ID.');
 if(input.operation==='prepare'||input.operation==='record-sent'){
  const [request]=await sql`SELECT w.asset,r.units::text,a.decimals FROM withdrawal_requests w JOIN fund_reservations r ON r.id=w.id JOIN ledger_assets a ON a.code=w.asset WHERE w.id=${input.id}::uuid`;
  if(!request)throw new HttpError(404,'Withdrawal not found.');
  if(request.asset===demoAsset){
   demoConfig();
   if(request.decimals!==6)throw new HttpError(503,'Invalid demo asset precision.');
  }
  return handleTransfer(sql,user,input,request);
 }
 if(outcome){
  const evidence=typeof input.evidenceReference==='string'?input.evidenceReference.trim():'';
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  if(input.confirm!==true||/[\x00-\x1f\x7f]/.test(evidence)||/[\x00-\x1f\x7f]/.test(reason))throw new HttpError(400,'Confirm the operation and check the supplied details.');
  if((input.operation==='record-completed'||input.operation==='record-refund'||input.unsent===true)&&(evidence.length<4||evidence.length>200))throw new HttpError(400,'Provide an evidence reference of 4–200 characters.');
  if(input.operation==='record-failed'&&(typeof input.unsent!=='boolean'||reason.length<4||reason.length>300))throw new HttpError(400,'Provide a customer-safe failure reason and transfer status.');
  try{
   if(input.operation==='record-completed')await sql`SELECT record_withdrawal_completion(${input.id}::uuid,${user.id}::uuid,${evidence})`;
   else if(input.operation==='record-failed')await sql`SELECT record_withdrawal_failure(${input.id}::uuid,${user.id}::uuid,${reason},${input.unsent},${evidence})`;
   else await sql`SELECT record_withdrawal_refund(${input.id}::uuid,${user.id}::uuid,${evidence})`;
  }catch(error){if(error.code==='40001'||error.code==='23505')throw new HttpError(409,'Withdrawal status changed or this evidence was already used. Check history before retrying.');if(error.code==='P0002')throw new HttpError(404,'Withdrawal not found.');if(error.code==='22023')throw new HttpError(400,'Check the reason and evidence reference.');throw error;}
  try{const rows=await sql`SELECT user_id FROM withdrawal_requests WHERE id=${input.id}::uuid`;if(rows[0])await attemptUserNotifications(rows[0].user_id);}catch(error){console.error('Withdrawal outcome email dispatch deferred',{code:error.code});}
  return {recorded:true,independentlyVerified:false};
 }
 throw new HttpError(400,'Unsupported payout operation.');
}

async function handleTransfer(sql,user,input,request){
 const demo=request.asset===demoAsset;
 if(input.operation==='prepare'){
  if(!destinationEncryptionConfigured())throw new HttpError(503,'Destination encryption is unavailable.');
  if(input.confirm!==true)throw new HttpError(400,'Confirm that you will handle this transfer externally.');
  try{await sql`SELECT prepare_manual_withdrawal(${input.id}::uuid,${user.id}::uuid)`;}
  catch(error){if(error.code==='40001')throw new HttpError(409,'The payout is not eligible or has already been assigned.');if(error.code==='P0002')throw new HttpError(404,'Withdrawal not found.');if(error.code==='22023')throw new HttpError(400,'A matching business account must be configured before preparing a payout.');throw error;}
  // Every disclosure is bound to the assigned operator and durably audited.
  const rows=await sql`WITH allowed AS (
   SELECT d.id,d.user_id,d.kind,d.asset,d.label,d.masked,d.encrypted_details FROM withdrawal_payout_preparations p
   JOIN withdrawal_requests w ON w.id=p.withdrawal_id JOIN withdrawal_destinations d ON d.id=w.destination_id
   WHERE p.withdrawal_id=${input.id}::uuid AND p.actor_id=${user.id}::uuid AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_records sent WHERE sent.withdrawal_id=p.withdrawal_id) AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_failures f WHERE f.withdrawal_id=p.withdrawal_id)
  ), audit AS (INSERT INTO withdrawal_payout_accesses(id,withdrawal_id,actor_id) SELECT gen_random_uuid(),${input.id}::uuid,${user.id}::uuid FROM allowed RETURNING id)
  SELECT allowed.* FROM allowed CROSS JOIN audit`;
  if(!rows.length)throw new HttpError(409,'Payout details are no longer available.');
  const row=rows[0],details=decryptDestination(row.encrypted_details,row.user_id,row.id);
  const counterparts=await sql`SELECT id,kind,asset FROM ledger_accounts WHERE user_id IS NULL AND kind IN ('custody','clearing') AND asset=${row.asset} ORDER BY kind,id`;
  return {demo:demo?demoInstructions(input.id,details.address,request.units):undefined,destination:{kind:row.kind,asset:row.asset,label:row.label,masked:row.masked,details},counterparts};
 }
 if(input.operation==='record-sent'){
  if(input.confirm!==true||typeof input.transferReference!=='string'||input.transferReference.trim().length<4||input.transferReference.trim().length>200||/[\x00-\x1f\x7f]/.test(input.transferReference)||typeof input.counterpartId!=='string'||!uuid.test(input.counterpartId))throw new HttpError(400,'Confirm the external transfer and provide its reference and matching business account.');
  let reference=input.transferReference.trim();
  if(demo){
   const [row]=await sql`SELECT d.id,d.user_id,d.encrypted_details FROM withdrawal_payout_preparations p
    JOIN withdrawal_requests w ON w.id=p.withdrawal_id JOIN withdrawal_destinations d ON d.id=w.destination_id
    WHERE p.withdrawal_id=${input.id}::uuid AND p.actor_id=${user.id}::uuid`;
   if(!row)throw new HttpError(409,'Prepare this demo transfer first.');
   const {address}=decryptDestination(row.encrypted_details,row.user_id,row.id);
   reference=await verifyDemoReceipt(reference,demoInstructions(input.id,address,request.units));
  }
  try{await sql`SELECT record_manual_withdrawal_sent(${input.id}::uuid,${user.id}::uuid,${reference},${input.counterpartId}::uuid)`;}
  catch(error){if(error.code==='40001'||error.code==='23505')throw new HttpError(409,'Payout already recorded, assigned to another operator, or reference already used.');if(error.code==='P0002')throw new HttpError(404,'Withdrawal not found.');if(error.code==='22023')throw new HttpError(400,'Check the transfer reference and business account.');throw error;}
  try{const rows=await sql`SELECT user_id FROM withdrawal_requests WHERE id=${input.id}::uuid`;if(rows[0])await attemptUserNotifications(rows[0].user_id);}catch(error){console.error('Withdrawal email dispatch deferred',{code:error.code});}
  return {recorded:true,receiptVerified:demo};
 }
}
