import {isAuthenticatedSuperAdmin} from './admin-roles.mjs';
import {requireAdmin,adminRole} from './admin-roles.mjs';
import {HttpError,checkPassword} from './core.mjs';
import {attemptUserNotifications} from './notifications.mjs';
export const customerId=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function requireCustomerScope(sql,user,id){
 const role=requireAdmin(user,{permission:'customers'});
 if(!customerId(id))throw new HttpError(400,'Invalid customer ID.');
 if(role!=='super_admin'&&!(await sql`SELECT admin_owns_customer(${user.id}::uuid,${id}::uuid) AS allowed`)[0].allowed)throw new HttpError(404,'Customer not found in your assigned accounts.');
 return role;
}
export async function customerManagementView(sql,user,id){
 const role=await requireCustomerScope(sql,user,id);
 const rows=await sql`SELECT u.id,u.email,u.profile,u.access_status,a.owner_id,coalesce(a.revision,0) AS owner_revision FROM app_users u LEFT JOIN customer_admin_assignments a ON a.user_id=u.id WHERE u.id=${id}`;
 if(!rows.length)throw new HttpError(404,'Customer not found.');
 const portfolios=await sql`SELECT id,label,strategy,status,revision,created_at FROM investment_portfolios WHERE user_id=${id} ORDER BY created_at DESC,id DESC LIMIT 100`;
 const events=await sql`SELECT id,actor_id,action,payload,created_at FROM customer_management_events WHERE user_id=${id} ORDER BY created_at DESC,id DESC LIMIT 100`;
 const sessions=await sql`SELECT count(*)::int AS count FROM app_sessions WHERE user_id=${id} AND expires_at>now()`;
 const owners=role==='super_admin'?await sql`SELECT u.id,u.email FROM app_users u LEFT JOIN staff_access s ON s.user_id=u.id WHERE u.access_status='active' AND u.email_verified_at IS NOT NULL AND u.mfa_secret IS NOT NULL AND ((s.active AND s.permissions ? 'customers') OR u.id=ANY(${(process.env.SUPER_ADMIN_IDS||'').split(',').map(v=>v.trim()).filter(customerId)}::uuid[])) ORDER BY u.email LIMIT 200`:[];
 return {customer:rows[0],portfolios,events,owners,sessionCount:sessions[0].count,superAdmin:role==='super_admin',limit:100};
}
export async function manageCustomer(sql,user,input){
 const role=await requireCustomerScope(sql,user,input.customerId);
 const operations=['profile.update','access.set','sessions.revoke','owner.set','portfolio.create','portfolio.update'];
 if(!operations.includes(input.operation)||!customerId(input.requestId)||typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.length>2000||!Number.isInteger(input.revision)||input.revision<0)throw new HttpError(400,'Provide a stable request, supported operation, revision and reason of 10–2,000 characters.');
 if(role!=='super_admin'&&input.operation==='owner.set')throw new HttpError(403,'Ownership changes require Super Admin.');
 const target=(await sql`SELECT u.id,u.profile,s.active FROM app_users u LEFT JOIN staff_access s ON s.user_id=u.id WHERE u.id=${input.customerId}`)[0];
 if(!target)throw new HttpError(404,'Customer not found.');
 if(target.active||adminRole({id:target.id,staff_access:target.active===false?{active:false}:null})||target.id===user.id)throw new HttpError(403,'Use staff management for staff accounts. Self-access changes are not allowed.');
 if(!isAuthenticatedSuperAdmin(user)&&!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password.');
 const data={reason:input.reason.trim(),revision:input.revision};
 if(input.operation==='profile.update'){
  if(typeof input.name!=='string'||input.name.trim().length<2||input.name.length>100||!input.expectedProfile||typeof input.expectedProfile!=='object')throw new HttpError(400,'Provide a name of 2–100 characters and the loaded profile.');
  Object.assign(data,{name:input.name.trim(),expectedProfile:input.expectedProfile});
 }
 if(input.operation==='access.set'){
  if(!['active','suspended','archived'].includes(input.status)||!['active','suspended','archived'].includes(input.expectedStatus))throw new HttpError(400,'Select a valid account status.');
  Object.assign(data,{status:input.status,expectedStatus:input.expectedStatus});
 }
 if(input.operation==='owner.set'){
  if(input.ownerId!==null&&!customerId(input.ownerId))throw new HttpError(400,'Select an eligible owner or unassign.');
  if(input.ownerId!==null){
   const owner=(await sql`SELECT u.id,u.email_verified_at,u.mfa_secret,u.access_status,s.active,s.permissions FROM app_users u LEFT JOIN staff_access s ON s.user_id=u.id WHERE u.id=${input.ownerId}`)[0];
   const superOwner=owner&&(process.env.SUPER_ADMIN_IDS||'').split(',').map(v=>v.trim()).includes(owner.id);
   if(!owner||owner.access_status!=='active'||!owner.email_verified_at||!owner.mfa_secret||!(superOwner||owner.active&&owner.permissions.includes('customers')))throw new HttpError(400,'Owner must be active, verified, MFA-enrolled and authorized for customer records.');
  }
  data.ownerId=input.ownerId;
 }
 if(input.operation.startsWith('portfolio.')){
  if(typeof input.label!=='string'||input.label.trim().length<2||input.label.length>100)throw new HttpError(400,'Provide a portfolio name of 2–100 characters.');
  data.label=input.label.trim();
  if(input.operation==='portfolio.create'){
   if(!['crypto','diversified','goal_based'].includes(input.strategy))throw new HttpError(400,'Select an investment portfolio category.');
   data.strategy=input.strategy;
  }else{
   if(!customerId(input.portfolioId)||!['open','paused','closed'].includes(input.status))throw new HttpError(400,'Select a portfolio and valid status.');
   Object.assign(data,{portfolioId:input.portfolioId,status:input.status});
  }
 }
 try{await sql`SELECT manage_investment_customer(${input.requestId}::uuid,${user.id}::uuid,${input.customerId}::uuid,${input.operation},${JSON.stringify(data)}::jsonb,${input.revision},${role==='super_admin'})`;}
 catch(error){if(error.code==='40001'||error.code==='23505')throw new HttpError(409,'Records or retry details changed. Refresh and reconcile before another operation.');if(error.code==='42501')throw new HttpError(403,'This customer or operation is not permitted.');if(error.code==='P0002')throw new HttpError(404,'Customer or portfolio not found.');throw error;}
 await attemptUserNotifications(input.customerId);
 return {saved:true,requestId:input.requestId,fundsChanged:false,tradesPlaced:false};
}
