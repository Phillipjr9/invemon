import {isAuthenticatedSuperAdmin} from './admin-roles.mjs';
import {requireCustomerScope} from './admin-customer-management.mjs';
import {attemptUserNotifications} from './notifications.mjs';
const requireStaffTarget=id=>['SUPER_ADMIN_IDS','FUNDING_ADMIN_IDS'].some(key=>(process.env[key]||'').split(',').map(v=>v.trim()).includes(id));
import {checkPassword,HttpError,randomUUID} from './core.mjs';
import {decimalToUnits} from './ledger.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function customerWorkspace(sql,user,id){
 await requireCustomerScope(sql,user,id);
 if(!uuid(id))throw new HttpError(400,'Invalid customer ID.');
 const customers=await sql`SELECT id,email,email_verified_at,created_at FROM app_users WHERE id=${id}`;
 if(!customers.length)throw new HttpError(404,'Customer not found.');
 const balances=await sql`SELECT b.asset,b.total_units,b.reserved_units,b.available_units,a.decimals FROM ledger_spendable_balances b JOIN ledger_assets a ON a.code=b.asset WHERE b.user_id=${id} ORDER BY b.asset`;
 const assets=await sql`SELECT code,decimals FROM ledger_assets ORDER BY code`;
 const payments=await sql`SELECT id,amount_usd::text,status,provider_id,provider_payment_id,provider_status,reconciliation_status,credited_journal_id,settled_asset,settled_units::text,created_at,updated_at FROM funding_requests WHERE user_id=${id} AND environment='production' ORDER BY created_at DESC,id DESC LIMIT 100`;
 const withdrawals=await sql`SELECT r.id,r.asset,r.units::text,r.state,r.created_at FROM fund_reservation_states r WHERE r.user_id=${id} AND r.purpose='withdrawal' ORDER BY r.created_at DESC,r.id DESC LIMIT 100`;
 const trades=await sql`SELECT t.quote_id AS id,q.source_asset,q.source_units::text,q.target_asset,q.target_units::text,t.created_at FROM dealer_trades t JOIN dealer_quotes q ON q.id=t.quote_id WHERE t.user_id=${id} ORDER BY t.created_at DESC,t.quote_id DESC LIMIT 100`;
 const adjustments=await sql`SELECT id,actor_id,asset,delta_units::text,before_units::text,after_units::text,reason,evidence_ref,journal_id,created_at FROM admin_balance_adjustments WHERE user_id=${id} ORDER BY created_at DESC,id DESC LIMIT 100`;
 await sql`INSERT INTO security_events(id,user_id,action) VALUES(${randomUUID()},${user.id},${'admin.customer.view:'+id})`;
 return {customer:customers[0],balances,assets,payments,withdrawals,trades,adjustments,limit:100,adjustmentsEnabled:process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED==='true',readOnlyCustomerView:true};
}
export async function adjustCustomerBalance(sql,user,input){
 await requireCustomerScope(sql,user,input.customerId);
 const target=(await sql`SELECT id FROM app_users WHERE id=${input.customerId} AND NOT EXISTS(SELECT 1 FROM staff_access WHERE user_id=${input.customerId} AND active)`)[0];
 if(!target||requireStaffTarget(input.customerId))throw new HttpError(403,'Customer adjustments cannot target staff accounts.');
 if(process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED!=='true')throw new HttpError(503,'Real balance adjustments are disabled. Apply migration 021 and complete operational review before enabling.');
 if(!uuid(input.id)||!uuid(input.customerId)||typeof input.asset!=='string'||input.asset.length>80||typeof input.expectedUnits!=='string'||! /^(0|[1-9][0-9]{0,77})$/.test(input.expectedUnits)||!['credit','debit'].includes(input.direction)||typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.length>2000||typeof input.evidenceRef!=='string'||input.evidenceRef.trim().length<3||input.evidenceRef.length>200||input.acknowledged!==true)throw new HttpError(400,'Provide a stable request ID, customer, asset, amount, current balance, reason, unique evidence reference and acknowledgement.');
 if(!isAuthenticatedSuperAdmin(user)&&!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password for this adjustment.');
 const assets=await sql`SELECT decimals FROM ledger_assets WHERE code=${input.asset}`;
 if(!assets.length)throw new HttpError(400,'Select a registered ledger asset and network.');
 let units;try{units=decimalToUnits(input.amount,assets[0].decimals);if(BigInt(units)===0n||units.length>38)throw new Error();}catch{throw new HttpError(400,'Enter a positive amount within asset precision and adjustment limits.');}
 const delta=input.direction==='debit'?'-'+units:units;
 try{
  const rows=await sql`SELECT admin_adjust_customer_balance(${input.id}::uuid,${user.id}::uuid,${input.customerId}::uuid,${input.asset},${delta},${input.expectedUnits},${input.reason.trim()},${input.evidenceRef.trim()}) AS journal_id`;
  await attemptUserNotifications(input.customerId);
  return {journalId:rows[0].journal_id,adjustmentId:input.id,providerPaymentChanged:false};
 }catch(error){
  if(error.code==='P0002')throw new HttpError(404,'Customer or asset not found.');
  if(['40001','23505'].includes(error.code))throw new HttpError(409,'Balance changed, insufficient unreserved funds, duplicate evidence or changed retry details. Reload and reconcile before another adjustment.');
  throw error;
 }
}
