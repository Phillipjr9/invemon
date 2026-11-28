import {spawnSync} from 'node:child_process';
// Explicit, temporary deployment operation. Never migrate on ordinary previews.
function run(args){const result=spawnSync(process.execPath,args,{stdio:'inherit',env:process.env});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}
if(process.env.RUN_DB_MIGRATIONS==='true'){
 if(process.env.VERCEL_ENV!=='production')throw new Error('Hosted migrations require an explicitly authorized production build.');
 console.log('Applying the complete numbered database schema atomically.');
 run(['scripts/migrate-neon.mjs']);
 run(['scripts/verify-deployment-schema.mjs']);
}
run(['node_modules/vite/bin/vite.js','build']);
