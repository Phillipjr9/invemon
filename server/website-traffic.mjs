import {createSign} from 'node:crypto';
import {HttpError} from './core.mjs';

// Per-instance cache limits provider requests; it is not a shared/global quota.
let cached=null, inFlight=null;
const CACHE_MS=60_000;
async function requestJson(url,options){
 let response;
 try{response=await fetch(url,{...options,signal:AbortSignal.timeout(8000),redirect:'error'});}catch{throw new HttpError(503,'Google Analytics is unavailable. Try again later.');}
 if(!response.ok)throw new HttpError(503,'Google Analytics report unavailable. Check the service account access, API and property configuration.');
 try{return await response.json();}catch{throw new HttpError(503,'Google Analytics returned an invalid response.');}
}
async function loadReport(){
 const property=process.env.GA4_PROPERTY_ID, email=process.env.GA4_SERVICE_ACCOUNT_EMAIL, privateKey=process.env.GA4_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g,'\n');
 if(!property||!/^\d{1,20}$/.test(property)||!email||!privateKey)throw new HttpError(503,'Traffic reporting is not configured. A deployment administrator must configure read-only Google Analytics access.');
 const now=Math.floor(Date.now()/1000), encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 const unsigned=`${encode({alg:'RS256',typ:'JWT'})}.${encode({iss:email,scope:'https://www.googleapis.com/auth/analytics.readonly',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600})}`;
 let assertion;
 try{assertion=`${unsigned}.${createSign('RSA-SHA256').update(unsigned).end().sign(privateKey,'base64url')}`;}catch{throw new HttpError(503,'Traffic reporting credentials are invalid. Contact a deployment administrator.');}
 const auth=await requestJson('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
 if(typeof auth.access_token!=='string'||!auth.access_token)throw new HttpError(503,'Google Analytics authorization failed.');
 const report=await requestJson(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,{method:'POST',headers:{authorization:`Bearer ${auth.access_token}`,'content-type':'application/json'},body:JSON.stringify({dateRanges:[{startDate:'29daysAgo',endDate:'today'}],metrics:[{name:'activeUsers'},{name:'sessions'},{name:'screenPageViews'}],limit:1})});
 const expected=['activeUsers','sessions','screenPageViews'];
 if(!Array.isArray(report.metricHeaders)||expected.some((name,i)=>report.metricHeaders[i]?.name!==name)||report.metricHeaders.length!==3||report.rows!==undefined&&!Array.isArray(report.rows)||report.rows?.length>1)throw new HttpError(503,'Google Analytics returned an invalid report.');
 const values=report.rows?.[0]?.metricValues;
 if(report.rows?.length&&(!Array.isArray(values)||values.length!==3||values.some(v=>typeof v.value!=='string'||!/^\d+$/.test(v.value))))throw new HttpError(503,'Google Analytics returned an invalid report.');
 return {activeUsers:values?.[0]?.value??'0',sessions:values?.[1]?.value??'0',pageViews:values?.[2]?.value??'0',days:30,timezone:typeof report.metadata?.timeZone==='string'?report.metadata.timeZone:null,subjectToThresholding:report.metadata?.subjectToThresholding===true,aggregated:Array.isArray(report.metadata?.samplingMetadatas)&&report.metadata.samplingMetadatas.length>0,asOf:new Date().toISOString()};
}
export async function websiteTraffic(){
 if(cached&&Date.now()-cached.at<CACHE_MS){if(cached.error)throw new HttpError(503,cached.error);return cached.value;}
 if(!inFlight)inFlight=loadReport().then(value=>{cached={at:Date.now(),value};return value;}).catch(error=>{cached={at:Date.now(),error:error instanceof HttpError?error.message:'Traffic reporting is unavailable.'};throw new HttpError(503,cached.error);}).finally(()=>{inFlight=null;});
 return inFlight;
}
