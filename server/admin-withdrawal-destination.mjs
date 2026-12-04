import {isAuthenticatedSuperAdmin} from './admin-roles.mjs';
import {HttpError,checkPassword,randomUUID} from './core.mjs';
import {requireAdmin} from './admin-roles.mjs';
import {decryptDestination,destinationEncryptionConfigured} from './withdrawals.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function revealWithdrawalDestination(sql,user,input){
 const role=requireAdmin(user,{permission:'withdrawals'});
 if(typeof input.id!=='string'||!uuid.test(input.id))throw new HttpError(400,'Invalid withdrawal ID.');
 if(!isAuthenticatedSuperAdmin(user)&&!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password.');
 if(!destinationEncryptionConfigured())throw new HttpError(503,'Destination encryption is unavailable.');
 // Scope and audit insertion happen in one statement. No plaintext is persisted in the audit.
 const rows=await sql`WITH allowed AS (
  SELECT d.id,d.user_id,d.kind,d.asset,d.label,d.masked,d.encrypted_details FROM withdrawal_requests w
  JOIN withdrawal_destinations d ON d.id=w.destination_id
  WHERE w.id=${input.id}::uuid AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,w.user_id))
 ), audit AS (
  INSERT INTO withdrawal_destination_review_accesses(id,withdrawal_id,actor_id)
  SELECT ${randomUUID()}::uuid,${input.id}::uuid,${user.id}::uuid FROM allowed RETURNING id
 ) SELECT allowed.* FROM allowed CROSS JOIN audit`;
 if(!rows.length)throw new HttpError(404,'Withdrawal not found.');
 const row=rows[0];
 return {destination:{kind:row.kind,asset:row.asset,label:row.label,masked:row.masked,details:decryptDestination(row.encrypted_details,row.user_id,row.id)}};
}
