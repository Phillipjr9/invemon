import {HttpError} from './core.mjs';
const includes=(name,id)=>(process.env[name]||'').split(',').map(value=>value.trim()).filter(Boolean).includes(id);
export const STAFF_PERMISSIONS=['customers','deposits','withdrawals','orders','analytics'];
export function adminPermissions(user){return adminRole(user)==='super_admin'?STAFF_PERMISSIONS:user?.staff_access?(user.staff_access.active?user.staff_access.permissions:[]):adminRole(user)==='admin'?STAFF_PERMISSIONS:[];}
export function adminRole(user){
 if(!user?.id)return null;
 if(includes('SUPER_ADMIN_IDS',user.id))return 'super_admin';
 if(user.staff_access)return user.staff_access.active?'admin':null;
 if(includes('FUNDING_ADMIN_IDS',user.id))return 'admin';
 return null;
}
export function requireAdmin(user,{superOnly=false,permission=null}={}){
 const role=adminRole(user);
 if(!role||!user.email_verified_at||!user.mfa_secret||!user.mfa_verified)throw new HttpError(403,'Administration requires an authorized role, verified email and an MFA-verified session.');
 if(superOnly&&role!=='super_admin')throw new HttpError(403,'This action requires Super Admin permission.');
 if(permission&&role!=='super_admin'&&!adminPermissions(user).includes(permission))throw new HttpError(403,'Your staff permissions do not allow this operation.');
 return role;
}

// Only a verified, MFA-authenticated Super Admin may skip per-action password prompts.
export const isAuthenticatedSuperAdmin=user=>adminRole(user)==='super_admin'&&Boolean(user.email_verified_at&&user.mfa_secret&&user.mfa_verified);
