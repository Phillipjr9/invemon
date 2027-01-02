import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
const pg=new PGlite();for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL('../db/'+file,import.meta.url),'utf8'));
function query(text,values=[]){return {text,values,then(resolve,reject){return pg.query(text,values).then(r=>r.rows).then(resolve,reject);}};}
function sql(parts,...values){return query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);}
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.NODE_ENV='production';process.env.APP_ORIGIN='https://invemon.example';
const {sha,hashPassword}=await import('../server/core.mjs');const {default:handler}=await import('../server/routes/team.mjs');
const password='Strong team test password!',hash=await hashPassword(password);const users={};let ip=0;
for(const role of ['super','limited','customer','unverified','noMfa']){const id=randomUUID(),token=Array.from(role).map(c=>c.charCodeAt(0).toString(16)).join('').padEnd(64,'0').slice(0,64);users[role]={id,cookie:`__Host-invemon-session=${token}`};await pg.query('INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,$4,$5)',[id,`${role}@example.com`,hash,role==='unverified'?null:new Date(),role==='noMfa'?null:'test-secret']);await pg.query('INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval \'1 day\',true)',[sha(token),id]);}
process.env.SUPER_ADMIN_IDS=[users.super.id,users.unverified.id,users.noMfa.id].join(',');process.env.FUNDING_ADMIN_IDS=users.limited.id;
async function call({method='GET',data,role,manage=false,origin=process.env.APP_ORIGIN}={}){let status=200,value;const headers={};await handler({method,body:data,query:manage?{manage:'true'}:{},headers:{origin,'content-type':'application/json',cookie:users[role]?.cookie,'x-forwarded-for':`team-${++ip}`}},{setHeader(k,v){headers[k]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});return {status,value,headers};}
const id=randomUUID(),payload={id,requestId:randomUUID(),revision:0,name:'Actual Team Member',role:'Operations lead',bio:'A genuine team profile entered by an authorized Super Admin.',image:'https://images.example.com/portrait.jpg',imageCredit:'Photographer · permission obtained',links:{linkedin:'https://www.linkedin.com/in/example-person/'},sortOrder:10,published:false,rightsConfirmed:true,reason:'Create actual authorized profile',currentPassword:password};
test('public reads expose only published profiles; management and all mutations are Super Admin only',async()=>{
 assert.deepEqual((await call()).value,{members:[]});assert.equal((await call({manage:true})).status,401);
 for(const role of ['customer','limited','unverified']){assert.equal((await call({role,manage:true})).status,403);assert.equal((await call({role,method:'POST',data:payload})).status,403);}
 assert.equal((await call({role:'noMfa',manage:true})).status,200,'an authorized Admin with verified email can enter using email-code sign-in alone');
 assert.equal((await call({role:'super',method:'POST',data:payload,origin:'https://evil.example'})).status,403);
 assert.equal((await call({role:'super',method:'POST',data:{...payload,currentPassword:undefined}})).status,200);
 assert.equal((await call({role:'super',method:'POST',data:payload})).status,200,'identical request remains idempotent');
 assert.deepEqual((await call()).value,{members:[]});const managed=await call({role:'super',manage:true});assert.equal(managed.value.members.length,1);assert.equal(managed.value.events.length,1);assert.equal(managed.headers['Cache-Control'],'no-store');
});
test('publication requires rights; rejects unsafe links, mismatched socials and invalid image formats',async()=>{
 const base={...payload,id:randomUUID(),requestId:randomUUID(),published:true};
 for(const change of [{rightsConfirmed:false},{image:''},{image:'javascript:alert(1)'},{image:'data:image/svg+xml;base64,PHN2Zz4='},{image:'data:image/png;base64,YmFk'},{image:'https://127.0.0.1/p.jpg'},{links:{linkedin:'https://evil.example/path'}},{links:{website:'https://user:pass@example.com/'}},{sortOrder:-1},{published:'true'}]){assert.equal((await call({role:'super',method:'POST',data:{...base,...change}})).status,400,JSON.stringify(change));}
});
test('publish/edit/unpublish is revision checked, audited and safe to retry',async()=>{
 const publish={...payload,requestId:randomUUID(),revision:1,published:true,reason:'Confirmed publication rights'};
 assert.equal((await call({role:'super',method:'POST',data:publish})).value.revision,2);
 assert.equal((await call({role:'super',method:'POST',data:publish})).value.revision,2);
 let result=await call();assert.equal(result.value.members.length,1);const member=result.value.members[0];assert.equal(member.name,payload.name);for(const key of ['revision','updated_at','actor_id','reason','currentPassword','payload_hash'])assert.equal(key in member,false);
 assert.equal((await call({role:'super',method:'POST',data:{...publish,name:'Changed replay'}})).status,409);
 assert.equal((await call({role:'super',method:'POST',data:{...publish,requestId:randomUUID(),name:'Stale write'}})).status,409);
 const unpublish={...publish,requestId:randomUUID(),revision:2,published:false,reason:'Remove from public view'};assert.equal((await call({role:'super',method:'POST',data:unpublish})).value.revision,3);assert.deepEqual((await call()).value.members,[]);
 const events=(await pg.query('SELECT * FROM homepage_team_events WHERE profile_id=$1 ORDER BY revision',[id])).rows;assert.equal(events.length,3);assert.equal(events[2].published,false);
 await assert.rejects(pg.query('DELETE FROM homepage_team_events'),/append-only/);await assert.rejects(pg.query('TRUNCATE homepage_team_events'),/append-only/);
});
test('audit insertion failure rolls back public profile mutation',async()=>{
 await pg.exec("CREATE FUNCTION fail_team_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test audit failure'; END $$; CREATE TRIGGER team_test_failure BEFORE INSERT ON homepage_team_events FOR EACH STATEMENT EXECUTE FUNCTION fail_team_event()");
 assert.equal((await call({role:'super',method:'POST',data:{...payload,revision:3,published:true,requestId:randomUUID()}})).status,500);assert.equal((await call()).value.members.length,0);assert.equal((await pg.query('SELECT revision FROM homepage_team WHERE id=$1',[id])).rows[0].revision,3);
 await pg.exec('DROP TRIGGER team_test_failure ON homepage_team_events; DROP FUNCTION fail_team_event()');
});
test('public display is stable and manual profiles remain distinct from editorial leaders',async()=>{
 for(const [name,sortOrder] of [['Zelda Team',20],['Alice Team',5]])assert.equal((await call({role:'super',method:'POST',data:{...payload,id:randomUUID(),requestId:randomUUID(),name,sortOrder,published:true}})).status,200);
 assert.deepEqual((await call()).value.members.map(m=>m.name),['Alice Team','Zelda Team']);
 const leaders=JSON.parse(fs.readFileSync(new URL('../src/content/investment-leaders.json',import.meta.url)));assert.equal(leaders.length,5);for(const leader of leaders){assert.ok(leader.organization&&leader.source&&leader.imageSource&&leader.licenseUrl);assert.equal((await pg.query('SELECT id FROM homepage_team WHERE name=$1',[leader.name])).rows.length,0);}
});
after(()=>pg.close());
