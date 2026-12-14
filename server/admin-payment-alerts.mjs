import {randomUUID} from './core.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function paymentAlertRecipientIds(){
 if(process.env.ADMIN_PAYMENT_ALERTS_ENABLED==='false')return [];
 const parse=value=>String(value||'').split(',').map(x=>x.trim().toLowerCase()).filter(x=>uuid.test(x));
 const superAdmins=parse(process.env.SUPER_ADMIN_IDS),allow=String(process.env.ADMIN_PAYMENT_ALERT_IDS||'').trim();
 const requested=allow?parse(allow):superAdmins;return [...new Set(requested.filter(id=>superAdmins.includes(id)))];
}
export async function queueAdminPaymentAlert(sql,{eventId,method,amount,reference,status}){
 if(!uuid.test(String(eventId||'')))throw new Error('Invalid payment alert event reference');
 if(!['crypto','ach','wire'].includes(method))throw new Error('Invalid payment alert method');
 if(typeof amount!=='string'||!/^\$?(?:0|[1-9][0-9]{0,9})\.[0-9]{2}$/.test(amount))throw new Error('Invalid payment alert amount');
 const ids=paymentAlertRecipientIds();if(!ids.length)return 0;
 const recipients=await sql`SELECT id FROM app_users WHERE id=ANY(${ids}::uuid[]) AND email_verified_at IS NOT NULL AND mfa_secret IS NOT NULL AND access_status='active'`;
 if(!recipients.length)return 0;
 const label=String(status).slice(0,80),eventKey=`admin-payment:${eventId}:${label.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,40)}`;
 const payload=JSON.stringify({name:'Payment operations',occurredAt:new Date().toISOString(),reference:String(reference).slice(0,64),method,amount,status:label});
 const queued=await sql`INSERT INTO email_outbox(id,user_id,event_key,type,payload)
 SELECT ${randomUUID()},recipient.id,${eventKey}||':'||recipient.id::text,'admin_payment_alert',${payload}::jsonb
 FROM unnest(${recipients.map(r=>r.id)}::uuid[]) recipient(id) ON CONFLICT(event_key) DO NOTHING RETURNING id`;
 return queued.length?recipients.map(row=>row.id):[];
}
