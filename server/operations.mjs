import schemaContract from './schema-contract.json' with {type:'json'};
import { timingSafeEqual } from 'node:crypto';
import { HttpError } from './core.mjs';

export function requireOperations(req) {
 const secret=process.env.OPS_SECRET;
 if(!secret||secret.length<32)throw new HttpError(503,'Operations access is not configured.');
 const expected=Buffer.from(`Bearer ${secret}`),actual=Buffer.from(String(req.headers.authorization||''));
 if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new HttpError(401,'Unauthorized.');
}
export const REQUIRED_TABLES=schemaContract.tables;
export async function schemaReadiness(sql){
 const tables=await sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema='public'`;
 const columns=await sql`SELECT table_name||'.'||column_name AS name FROM information_schema.columns WHERE table_schema='public'`;
 const functions=await sql`SELECT p.proname||'('||oidvectortypes(p.proargtypes)||')' AS name FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'`;
 const triggers=await sql`SELECT c.relname||'.'||t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')`;
 const missing=(expected,found)=>{const names=new Set(found.map(r=>r.name));return expected.filter(n=>!names.has(n));};
 return {missingTables:missing(schemaContract.tables,tables),missingColumns:missing(schemaContract.columns,columns),missingFunctions:missing(schemaContract.functions,functions),missingTriggers:missing(schemaContract.triggers,triggers)};
}
