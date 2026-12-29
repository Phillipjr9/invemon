import {test,after,mock} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL('../db/'+file,import.meta.url),'utf8'));
const sql=(parts,...values)=>pg.query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values).then(r=>r.rows);
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
const {readPortfolio,marketQuote}=await import('../server/portfolio.mjs');
const originalFetch=globalThis.fetch;let calls=[],mode='ok';
globalThis.fetch=async url=>{calls.push(url);if(mode==='throw')throw new Error('test network failure');const id=url.split('/').at(-1);return {ok:mode!=='status',json:async()=>({id:mode==='wrong'?'other':id,last_updated:mode==='stale'?'2000-01-01T00:00:00Z':mode==='future'?new Date(Date.now()+120000).toISOString():new Date().toISOString(),quotes:{USD:{price:mode==='invalid'?NaN:id==='btc-bitcoin'?60000:id==='usdc-usd-coin'?0.97:2000}}})};};
const user=randomUUID(),other=randomUUID();await pg.query("INSERT INTO app_users(id,email,password_hash) VALUES($1,'portfolio@example.com','no-login'),($2,'other@example.com','no-login')",[user,other]);
async function credit(asset,decimals,units,owner=user){await pg.query('INSERT INTO ledger_assets(code,decimals) VALUES($1,$2) ON CONFLICT DO NOTHING',[asset,decimals]);const custody=randomUUID(),liability=randomUUID();await pg.query("INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES($1,$2,'custody',NULL),($3,$2,'customer_liability',$4)",[custody,asset,liability,owner]);await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),randomUUID(),'test evidence '+randomUUID(),JSON.stringify([{accountId:custody,asset,units},{accountId:liability,asset,units:(-BigInt(units)).toString()}])]);return liability;}
test('empty accounts are confirmed empty and make no market calls',async()=>{const r=await readPortfolio(sql,user);assert.deepEqual(r.holdings,[]);assert.equal(r.totalValueUnits,'0');assert.equal(calls.length,0);assert.equal(r.costBasisAvailable,false);});
test('owner-scoped exact quantities, holds and supported estimates without Number conversion',async()=>{
 await credit('USD:BANK',2,'900719925474099312345');const btc=await credit('BTC:BITCOIN',8,'150000000');await credit('BTC:BITCOIN',8,'100000000',other);
 await pg.query('SELECT reserve_customer_funds($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),user,btc,'BTC:BITCOIN','50000000','withdrawal','portfolio-test']);
 const r=await readPortfolio(sql,user),b=r.holdings.find(h=>h.asset==='BTC:BITCOIN');assert.equal(b.units,'150000000');assert.equal(b.reservedUnits,'50000000');assert.equal(b.unreservedUnits,'100000000');assert.equal(b.valueUnits,'9000000000000');assert.equal(r.totalValueUnits,(900719925474099312345n*1000000n+9000000000000n).toString());assert.equal(r.holdings.length,2);assert.equal(JSON.stringify(r).includes('test evidence'),false);
});
test('canonical directory ledger codes retain exact 18-decimal balances and use their provider ID for valuation',async()=>{
 await credit('CP:NEW-TOKEN-ALPHA',18,'123456789012345678');const r=await readPortfolio(sql,user);const holding=r.holdings.find(h=>h.asset==='CP:NEW-TOKEN-ALPHA');assert.equal(holding.name,'new-token-alpha');assert.equal(holding.units,'123456789012345678');assert.equal(holding.decimals,18);assert.equal(holding.valueUnits,'24691357802');assert.ok(calls.some(url=>url.endsWith('/new-token-alpha')));
});
test('same-symbol unsupported networks are not priced; incomplete totals remain null',async()=>{
 await credit('BTC:UNSUPPORTED',8,'100000000');const r=await readPortfolio(sql,user);assert.equal(r.totalValueUnits,null);assert.deepEqual(r.unvaluedAssets,['BTC:UNSUPPORTED']);assert.equal(r.holdings.find(h=>h.asset==='BTC:UNSUPPORTED').valueUnits,null);
});
test('stablecoins use provider market prices and shared quotes are bounded-cached',async()=>{
 await credit('USDC:ETHEREUM',6,'100000000');await credit('USDC:BASE',6,'100000000');const count=calls.length;const r=await readPortfolio(sql,user);assert.equal(r.holdings.find(h=>h.asset==='USDC:ETHEREUM').valueUnits,'9700000000');assert.equal(calls.length-count,1);await readPortfolio(sql,user);assert.equal(calls.length-count,1);
});
test('market quotes refresh after the short cache window so portfolio values can follow price changes',async()=>{mode='ok';const before=calls.length,now=Date.now();await marketQuote('cache-refresh-test',now);await marketQuote('cache-refresh-test',now+10000);assert.equal(calls.length,before+1);await marketQuote('cache-refresh-test',now+16000);assert.equal(calls.length,before+2);});
test('provider failures, bad IDs, stale/future prices and invalid values never become zero',async()=>{
 for(const state of ['throw','status','wrong','stale','future','invalid']){mode=state;const quote=await marketQuote('test-'+state);assert.equal(quote,null,state);}mode='ok';
});
test('failed valuation still preserves recorded units and marks missing price',async()=>{
 await credit('SOL:SOLANA',9,'2000000000');mode='throw';try{const r=await readPortfolio(sql,user);const sol=r.holdings.find(h=>h.asset==='SOL:SOLANA');assert.equal(sol.units,'2000000000');assert.equal(sol.valueUnits,null);assert.ok(r.unvaluedAssets.includes('SOL:SOLANA'));assert.equal(r.totalValueUnits,null);}finally{mode='ok';}
});
test('balances summary requires authentication, stays read-only and ignores supplied user IDs',async()=>{
 process.env.DATABASE_URL='postgresql://test-only';const {default:handler}=await import('../server/routes/balances.mjs');let status,value;const res={setHeader(){},status(s){status=s;return this;},json(v){value=v;return this;}};await handler({method:'GET',url:'/api/balances?view=portfolio-summary&userId='+user,headers:{}},res);assert.equal(status,401);assert.equal(value.holdings,undefined);await handler({method:'POST',headers:{}},res);assert.equal(status,405);
 const {sha}=await import('../server/core.mjs');process.env.NODE_ENV='production';const token='d'.repeat(64);await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[sha(token),user]);await handler({method:'GET',url:'/api/balances?view=portfolio-summary&userId='+other,headers:{cookie:'__Host-invemon-session='+token}},res);assert.equal(status,200);assert.equal(value.holdings.find(h=>h.asset==='BTC:BITCOIN').units,'150000000');
});
after(async()=>{globalThis.fetch=originalFetch;await pg.close();});
