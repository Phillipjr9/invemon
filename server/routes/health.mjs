import { mfaConfigured } from '../mfa.mjs';
import { db,headers,HttpError,fail } from '../core.mjs';
import { requireOperations,schemaReadiness } from '../operations.mjs';
import { emailConfigured } from '../notifications.mjs';
import { liveDepositsEnabled } from '../funding.mjs';
import { destinationEncryptionConfigured } from '../withdrawals.mjs';
export default async function handler(req,res){
 headers(res);
 try{
  if(req.method!=='GET')throw new HttpError(405,'Method not allowed.');
  requireOperations(req);
  const sql=db();
  const schema=await schemaReadiness(sql);
  const missingMfaColumns=schema.missingColumns.filter(n=>n.startsWith('app_users.mfa_')||n==='app_sessions.mfa_verified');
  const mfaInUse=missingMfaColumns.length?false:(await sql`SELECT EXISTS(SELECT 1 FROM app_users WHERE mfa_secret IS NOT NULL) AS enabled`)[0].enabled;
  let originConfigured=false;
  try{
   const origin=new URL(process.env.APP_ORIGIN);
   const secure=origin.protocol==='https:'||(process.env.NODE_ENV!=='production'&&origin.protocol==='http:');
   originConfigured=secure&&!origin.username&&!origin.password&&origin.origin===String(process.env.APP_ORIGIN).replace(/\/$/,'');
  }catch{/* Invalid/missing configuration is not ready. */}
  const ready=Object.values(schema).every(missing=>missing.length===0)&&originConfigured&&(!mfaInUse||mfaConfigured());
  return res.status(ready?200:503).json({ready,databaseReachable:true,schema:{...schema,missingSupportColumns:schema.missingColumns.filter(n=>n.startsWith('support_requests.')),missingMfaColumns},configuration:{originConfigured,mfaConfigured:mfaConfigured(),mfaInUse,emailConfigured:emailConfigured(),supportStaffConfigured:Boolean(process.env.SUPPORT_AGENT_IDS?.trim()),maintenanceWritesEnabled:process.env.MAINTENANCE_WRITES_ENABLED==='true',internalTradingEnabled:process.env.INTERNAL_TRADING_ENABLED==='true',balanceAdjustmentsEnabled:process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED==='true',liveDepositsEnabled:liveDepositsEnabled(),withdrawalSubmissionEnabled:process.env.WITHDRAWALS_ENABLED==='true'&&destinationEncryptionConfigured()},notice:'Database/schema reachability and runtime flags only. Email delivery, data-provider health, backups, security and financial-service readiness are not certified.'});
 }catch(error){return fail(res,error);}
}
