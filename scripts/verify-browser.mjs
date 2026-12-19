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
async function run(port,file,env){
 const child=spawn(process.execPath,[`scripts/${file}`],{stdio:'inherit',env:{...process.env,SERVER_TEST_BASE_URL:`http://127.0.0.1:${port}`,TEST_BASE_URL:`http://127.0.0.1:${port}`,...env},signal:controller.signal});
 const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve);});
 if(code!==0)throw new Error(`${file} failed (${code})`);
}
// Every script below answers its own /api requests with page.route(), so the
// browser run needs no database or provider credentials — only Vite.
const SERVER_PORT=5187;
const serverPages=[
 'verify-editorial',
 'verify-live-refresh',
 'verify-trade-retry',
 'verify-server-accounts',
 'verify-market-news','verify-ledger-balance','verify-portfolio','verify-market-navigation','verify-team','verify-google-auth','verify-turnstile','verify-customer-accounts','verify-account-links-ui','verify-crypto-workspace','verify-support','verify-message-alerts','verify-mfa','verify-funding-page','verify-admin','verify-admin-queues','verify-admin-customers','verify-investment-customer-management','verify-secure-correspondence','verify-admin-staff','verify-admin-layout','verify-admin-operations','verify-withdrawals','verify-payout-checklist','verify-customer-history','verify-goals','verify-activity','verify-inventory-trading','verify-admin-inventory','verify-legal','verify-policy-acceptance','verify-privacy-choices'
];
// Not run here, and deliberately so:
//  verify-emails / verify-email-branding  expect the #emails preview studio,
//    which the customer app no longer renders.
//  verify-deployment-schema               needs DATABASE_URL and a deployed host.
//  verify-theme / verify-asset-logos / verify-market-charts / verify-transactions
//  / verify-accounting / verify-dashboard-editorial / verify-funding
//    click a guest-portfolio entry point that was removed when the dashboard
//    became account-only. They need rewriting against a signed-in session
//    before they can be trusted in CI.
try{
 await serve(SERVER_PORT,'server');
 const filter=process.env.BROWSER_TEST_FILTER;
 const selected=[...(process.env.VITE_GOOGLE_MAPS_API_KEY?['verify-signup-address']:[]),...serverPages]
  .filter(file=>!filter||file.includes(filter));
 for(const file of selected)await run(SERVER_PORT,`${file}.mjs`);
}finally{controller.abort();for(const server of servers)server.kill('SIGTERM');}
