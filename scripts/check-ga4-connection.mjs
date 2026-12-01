// Run locally, not in a browser. Never upload the service-account JSON to the repository.
// Usage: node check-ga4-connection.mjs /path/to/service-account.json
import {readFile} from 'node:fs/promises';
import {createSign} from 'node:crypto';

const property='566325526';
async function main(){
 if(process.argv.length!==3)throw new Error('Provide the path to your downloaded replacement service-account JSON file.');
 let credentials;
 try{credentials=JSON.parse(await readFile(process.argv[2],'utf8'));}catch{throw new Error('Could not read the service-account JSON file. Check its path and try again.');}
 if(credentials.type!=='service_account'||typeof credentials.client_email!=='string'||typeof credentials.private_key!=='string')throw new Error('The file is not a valid service-account credential.');
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const now=Math.floor(Date.now()/1000);
 const unsigned=`${encode({alg:'RS256',typ:'JWT'})}.${encode({iss:credentials.client_email,scope:'https://www.googleapis.com/auth/analytics.readonly',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600})}`;
 let assertion;
 try{assertion=`${unsigned}.${createSign('RSA-SHA256').update(unsigned).end().sign(credentials.private_key,'base64url')}`;}catch{throw new Error('The file does not contain a usable private key.');}
 let auth;
 try{auth=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(15000),redirect:'error'});}catch{throw new Error('Could not contact Google authorization. Check your connection.');}
 if(!auth.ok)throw new Error(`Google authorization failed (HTTP ${auth.status}). Check that the new key is active and the computer clock is correct.`);
 let token;try{token=(await auth.json()).access_token;}catch{}if(typeof token!=='string'||!token)throw new Error('Google did not return an access token.');
 let response;
 try{response=await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({dateRanges:[{startDate:'29daysAgo',endDate:'today'}],metrics:[{name:'activeUsers'},{name:'sessions'},{name:'screenPageViews'}],limit:1}),signal:AbortSignal.timeout(15000),redirect:'error'});}catch{throw new Error('Could not contact the Google Analytics Data API. Check your connection.');}
 if(!response.ok)throw new Error(`Google Analytics report failed (HTTP ${response.status}). Check the API is enabled and the service account has Viewer access to property ${property}.`);
 let report;try{report=await response.json();}catch{throw new Error('Google Analytics returned an invalid response.');}
 const names=['activeUsers','sessions','screenPageViews'];
 if(!Array.isArray(report.metricHeaders)||report.metricHeaders.length!==3||names.some((n,i)=>report.metricHeaders[i]?.name!==n)||report.rows!==undefined&&!Array.isArray(report.rows)||report.rows?.length>1)throw new Error('Google Analytics returned an unexpected report.');
 const values=report.rows?.[0]?.metricValues;
 if(report.rows?.length&&(!Array.isArray(values)||values.length!==3||values.some(v=>typeof v.value!=='string'||!/^\d+$/.test(v.value))))throw new Error('Google Analytics returned an unexpected report.');
 console.log('SUCCESS: the service account can read the GA4 report for property '+property+'.');
 console.log('This checks the local JSON file, not the Vercel environment or website tracking.');
}
main().catch(error=>{console.error(`FAILED: ${error.message}`);process.exitCode=1;});
