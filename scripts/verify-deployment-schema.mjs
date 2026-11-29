// Read-only hosted migration verification. Credentials remain in the environment.
import {neon} from '@neondatabase/serverless';
import {schemaReadiness} from '../server/operations.mjs';
import contract from '../server/schema-contract.json' with {type:'json'};
if(!process.env.DATABASE_URL)throw new Error('Database configuration is required.');
const sql=neon(process.env.DATABASE_URL);
const schema=await schemaReadiness(sql);
if(Object.values(schema).some(missing=>missing.length)){
 console.error('Deployment schema contract failed',schema);
 process.exit(1);
}
console.log(`Deployment schema verified: ${contract.tables.length} tables/views, ${contract.columns.length} columns, ${contract.functions.length} routines, ${contract.triggers.length} enabled protection/event triggers.`);
