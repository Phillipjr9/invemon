import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
const servers=[],controller=new AbortController();
async function serve(port,mode){
 const base=`http://127.0.0.1:${port}`;
 const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','0.0.0.0','--port',String(port),'--strictPort'],{stdio:'inherit',env:{...process.env,VITE_ACCOUNT_MODE:mode}});servers.push(server);
 for(let i=0;i<100;i++){
  if(server.exitCode!==null)throw new Error('Browser test server exited');
  try{if((await fetch(base)).ok)return base;}catch{/* Wait for Vite. */}
  await setTimeout(100);
 }
 throw new Error('Browser test server did not become ready');
}
async function run(file,env){
 const child=spawn(process.execPath,[`scripts/${file}`],{stdio:'inherit',env:{...process.env,...env},signal:controller.signal});
 const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve);});
 if(code!==0)throw new Error(`${file} failed (${code})`);
}
try{
 const serverBase=await serve(5187,'server');
 for(const file of [...(process.env.VITE_GOOGLE_MAPS_API_KEY?['verify-signup-address.mjs']:[]),'verify-market-news.mjs','verify-ledger-balance.mjs','verify-portfolio.mjs','verify-team.mjs','verify-google-auth.mjs','verify-turnstile.mjs','verify-customer-accounts.mjs','verify-account-links-ui.mjs','verify-crypto-workspace.mjs','verify-support.mjs','verify-message-alerts.mjs','verify-mfa.mjs','verify-funding-page.mjs','verify-admin.mjs','verify-admin-queues.mjs','verify-admin-customers.mjs','verify-investment-customer-management.mjs','verify-secure-correspondence.mjs','verify-admin-staff.mjs','verify-admin-layout.mjs','verify-admin-operations.mjs','verify-withdrawals.mjs','verify-payout-checklist.mjs','verify-customer-history.mjs','verify-goals.mjs','verify-activity.mjs','verify-inventory-trading.mjs','verify-admin-inventory.mjs','verify-legal.mjs','verify-policy-acceptance.mjs','verify-privacy-choices.mjs'])if(!process.env.BROWSER_TEST_FILTER||file.includes(process.env.BROWSER_TEST_FILTER))await run(file,{SERVER_TEST_BASE_URL:serverBase});
}finally{controller.abort();for(const server of servers)server.kill('SIGTERM');}
