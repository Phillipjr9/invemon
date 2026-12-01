import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {websiteTraffic} from '../server/website-traffic.mjs';

test('read-only GA4 aggregate request is signed, bounded and cached',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 process.env.GA4_PROPERTY_ID='566325526';process.env.GA4_SERVICE_ACCOUNT_EMAIL='test@example.invalid';process.env.GA4_SERVICE_ACCOUNT_PRIVATE_KEY=privateKey.export({type:'pkcs8',format:'pem'});
 const original=globalThis.fetch, calls=[];
 globalThis.fetch=async(url,opts)=>{calls.push([url,opts]);if(calls.length===1){const assertion=opts.body.get('assertion'),[header,payload,signature]=assertion.split('.');assert.equal(verify('RSA-SHA256',Buffer.from(`${header}.${payload}`),publicKey,Buffer.from(signature,'base64url')),true);const claims=JSON.parse(Buffer.from(payload,'base64url'));assert.equal(claims.scope,'https://www.googleapis.com/auth/analytics.readonly');return {ok:true,json:async()=>({access_token:'test-token'})};}
  assert.equal(url,'https://analyticsdata.googleapis.com/v1beta/properties/566325526:runReport');assert.equal(opts.headers.authorization,'Bearer test-token');const request=JSON.parse(opts.body);assert.deepEqual(request.metrics.map(x=>x.name),['activeUsers','sessions','screenPageViews']);assert.deepEqual(request.dateRanges,[{startDate:'29daysAgo',endDate:'today'}]);return {ok:true,json:async()=>({metricHeaders:[{name:'activeUsers'},{name:'sessions'},{name:'screenPageViews'}],rows:[{metricValues:[{value:'13'},{value:'21'},{value:'34'}]}],metadata:{timeZone:'America/Los_Angeles',subjectToThresholding:true}})};};
 try{const [a,b]=await Promise.all([websiteTraffic(),websiteTraffic()]);assert.deepEqual(a,b);assert.equal(calls.length,2);assert.equal(a.activeUsers,'13');assert.equal(a.sessions,'21');assert.equal(a.pageViews,'34');assert.equal(a.subjectToThresholding,true);assert.equal(a.timezone,'America/Los_Angeles');await websiteTraffic();assert.equal(calls.length,2);}finally{globalThis.fetch=original;}
});
