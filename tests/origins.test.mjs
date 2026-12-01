import {test} from 'node:test';
import assert from 'node:assert/strict';
import {guard} from '../server/core.mjs';

test('explicit browser origins are exact, secure, and separate from the canonical origin',()=>{
 const original={APP_ORIGIN:process.env.APP_ORIGIN,ADDITIONAL_APP_ORIGINS:process.env.ADDITIONAL_APP_ORIGINS,NODE_ENV:process.env.NODE_ENV};
 const check=origin=>guard({method:'POST',headers:{origin,'content-type':'application/json'}},['POST']);
 try{
  process.env.NODE_ENV='production';process.env.APP_ORIGIN='https://www.invemon.org';process.env.ADDITIONAL_APP_ORIGINS='https://invemon.vercel.app';
  assert.doesNotThrow(()=>check('https://www.invemon.org'));assert.doesNotThrow(()=>check('https://invemon.vercel.app'));
  for(const origin of ['https://invemon.vercel.app.attacker.invalid','http://invemon.vercel.app','null',undefined])assert.throws(()=>check(origin),{status:403});
  process.env.ADDITIONAL_APP_ORIGINS='https://invemon.vercel.app/path';assert.throws(()=>check('https://www.invemon.org'),{status:503});
  process.env.ADDITIONAL_APP_ORIGINS='http://invemon.vercel.app';assert.throws(()=>check('https://www.invemon.org'),{status:503});
  process.env.ADDITIONAL_APP_ORIGINS='';process.env.APP_ORIGIN='https://www.invemon.org, https://invemon.vercel.app';assert.throws(()=>check('https://www.invemon.org'),{status:503});
 }finally{for(const [key,value] of Object.entries(original)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
