import {HttpError,checkPassword,randomUUID} from './core.mjs';
import {requireCustomerScope,customerId} from './admin-customer-management.mjs';
import {attemptUserNotifications} from './notifications.mjs';

export const CADENCES=['daily','weekly','monthly'];
const MAX_ENTRIES=750;
const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
const validDate=value=>ISO_DATE.test(value)&&!value.startsWith('0000')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

function requireGeneratorEnabled(){
 if(process.env.ADMIN_ACTIVITY_GENERATOR_ENABLED!=='true')throw new HttpError(503,'History generation is disabled. Set ADMIN_ACTIVITY_GENERATOR_ENABLED=true after operational review.');
}

/** Normalise and re-validate the request before it reaches the SQL function. */
export function generationInput(input){
 const cadence=input.cadence;
 const perPeriod=Number(input.perPeriod);
 if(!CADENCES.includes(cadence))throw new HttpError(400,'Choose a daily, weekly or monthly cadence.');
 if(!Number.isInteger(perPeriod)||perPeriod<1||perPeriod>5)throw new HttpError(400,'Choose 1-5 entries per period.');
 for(const key of ['startDate','endDate'])if(typeof input[key]!=='string'||!validDate(input[key]))throw new HttpError(400,'Choose valid start and end dates (YYYY-MM-DD, UTC).');
 if(input.startDate>input.endDate)throw new HttpError(400,'The start date must not be later than the end date.');
 const today=new Date().toISOString().slice(0,10);
 if(input.endDate>today)throw new HttpError(400,'Generated entries cannot be dated after today.');
 if(Date.parse(input.endDate)-Date.parse(input.startDate)>3650*86400000)throw new HttpError(400,'Choose a range of ten years or less.');
 if(typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.length>500)throw new HttpError(400,'Give a reason of 10-500 characters.');
 if(typeof input.evidenceRef!=='string'||input.evidenceRef.trim().length<3||input.evidenceRef.length>200)throw new HttpError(400,'Give a unique evidence reference of 3-200 characters.');
 if(!customerId(input.customerId)||!customerId(input.id))throw new HttpError(400,'Provide a stable request ID and customer.');
 if(input.acknowledged!==true)throw new HttpError(400,'Acknowledge that this history will be recorded in the account.');
 if(typeof input.seed!=='string'||input.seed.length<1||input.seed.length>80)throw new HttpError(400,'Provide a seed of 1-80 characters.');
 return {cadence,perPeriod,startDate:input.startDate,endDate:input.endDate,reason:input.reason.trim(),evidenceRef:input.evidenceRef.trim(),seed:input.seed,id:input.id,customerId:input.customerId};
}

export async function generateCustomerActivity(sql,user,input){
 await requireCustomerScope(sql,user,input.customerId);
 requireGeneratorEnabled();
 const valid=generationInput(input);
 const target=(await sql`SELECT u.id,(EXISTS(SELECT 1 FROM staff_access s WHERE s.user_id=u.id AND s.active)) AS staff FROM app_users u WHERE u.id=${valid.customerId}`)[0];
 if(!target)throw new HttpError(404,'Customer not found.');
 if(target.staff||valid.customerId===user.id)throw new HttpError(403,'Generated history cannot target staff accounts or your own account.');
 if(!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password to generate history.');
 const assets=await sql`SELECT code,decimals FROM ledger_assets WHERE code='USD'`;
 if(!assets.length)throw new HttpError(503,'The USD ledger asset is not installed.');
 try{
  const rows=await sql`SELECT out_journal_id,out_occurred_at,out_direction,out_units,out_merchant,out_category
   FROM admin_activity_generate(${valid.id}::uuid,${user.id}::uuid,${valid.customerId}::uuid,'USD',${valid.cadence},${valid.perPeriod},${valid.startDate}::date,${valid.endDate}::date,${valid.seed},${valid.reason},${valid.evidenceRef})`;
  await attemptUserNotifications(valid.customerId);
  return {
   generationId:valid.id,
   customerId:valid.customerId,
   asset:'USD',decimals:assets[0].decimals,
   cadence:valid.cadence,perPeriod:valid.perPeriod,startDate:valid.startDate,endDate:valid.endDate,
   entries:rows.map(row=>({journalId:row.out_journal_id,occurredAt:row.out_occurred_at,direction:row.out_direction,units:row.out_units,merchant:row.out_merchant,category:row.out_category})),
   count:rows.length,
   generated:true,
   notice:'Posted ledger entries. No external payment, trade or custody is implied.',
  };
 }catch(error){
  if(error.code==='P0002')throw new HttpError(404,'Customer or asset not found.');
  if(error.code==='23505')throw new HttpError(409,'That evidence reference was already used. Provide a unique reference.');
  if(error.code==='40001')throw new HttpError(409,'This request was retried with different details. Reload before trying again.');
  if(error.code==='22023')throw new HttpError(400,String(error.message||'The generation request was rejected.'));
  throw error;
 }
}

export async function activityGenerationHistory(sql,user,customer){
 await requireCustomerScope(sql,user,customer);
 const rows=await sql`SELECT g.id,g.actor_id,g.asset,g.cadence,g.per_period,g.start_date,g.end_date,
  g.opening_units::text,g.closing_units::text,g.credit_count,g.debit_count,g.credit_units::text,g.debit_units::text,
  g.journal_count,g.reason,g.evidence_ref,g.created_at,
  (SELECT jsonb_agg(jsonb_build_object('journalId',se.journal_id,'occurredAt',j.created_at,'direction',se.direction,
    'units',se.magnitude_units::text,'merchant',se.merchant,'category',se.category) ORDER BY se.sequence)
   FROM admin_activity_generator_entries se JOIN ledger_journals j ON j.id=se.journal_id WHERE se.generation_id=g.id) AS entries
  FROM admin_activity_generations g WHERE g.user_id=${customer} ORDER BY g.created_at DESC,g.id DESC LIMIT 20`;
 await sql`INSERT INTO security_events(id,user_id,action) VALUES(${randomUUID()},${user.id},${'admin.customer.activity_viewed:'+customer})`;
 return {generations:rows,limit:20,generatorEnabled:process.env.ADMIN_ACTIVITY_GENERATOR_ENABLED==='true'};
}
