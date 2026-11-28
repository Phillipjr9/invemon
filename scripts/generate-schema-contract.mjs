// Local-only: derive the reviewed mandatory schema contract from an isolated DB.
import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
const pg=new PGlite();
try{
 for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL('../db/'+file,import.meta.url),'utf8'));
 const rows=async q=>(await pg.query(q)).rows.map(r=>r.name);
 const tables=await rows("SELECT table_name AS name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1");
 const columns=await rows("SELECT table_name||'.'||column_name AS name FROM information_schema.columns WHERE table_schema='public' ORDER BY 1");
 const functions=await rows("SELECT p.proname||'('||oidvectortypes(p.proargtypes)||')' AS name FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' ORDER BY 1");
 const triggers=await rows("SELECT c.relname||'.'||t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY 1");
 fs.writeFileSync(new URL('../server/schema-contract.json',import.meta.url),JSON.stringify({tables,columns,functions,triggers},null,2)+'\n');
}finally{await pg.close();}
