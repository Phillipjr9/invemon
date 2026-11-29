import {XMLParser,XMLValidator} from 'fast-xml-parser';
const FEED='https://www.cnbc.com/id/10000664/device/rss/rss.html';
const MAX_BYTES=262144,TTL=300000;
let cached=null,pending=null;
export function parseMarketNews(xml,now=Date.now()){
 if(typeof xml!=='string'||Buffer.byteLength(xml)>MAX_BYTES||/<!DOCTYPE|<!ENTITY/i.test(xml)||XMLValidator.validate(xml)!==true)throw new Error('Invalid news feed');
 const data=new XMLParser({ignoreAttributes:true,processEntities:false,trimValues:true,parseTagValue:false}).parse(xml);
 const items=data?.rss?.channel?.item;
 if(!items)throw new Error('News feed has no items');
 const seen=new Set();
 const articles=(Array.isArray(items)?items:[items]).flatMap(item=>{
  if(typeof item?.title!=='string'||typeof item?.link!=='string'||typeof item?.pubDate!=='string')return [];
  let url;try{url=new URL(item.link);}catch{return [];}
  const published=Date.parse(item.pubDate),title=item.title.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").trim().slice(0,240);
  if(url.protocol!=='https:'||url.hostname!=='www.cnbc.com'||url.username||url.password||url.port||!title||!Number.isFinite(published)||published>now+60000||now-published>7*86400000)return [];
  url.hash='';url.search='';if(seen.has(url.href))return [];seen.add(url.href);
  return [{title,url:url.href,publisher:'CNBC',publishedAt:new Date(published).toISOString()}];
 }).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,6);
 if(!articles.length)throw new Error('No recent valid headlines');
 return {articles,fetchedAt:new Date(now).toISOString(),source:'CNBC market RSS',notice:'Publisher headlines, not investment advice. Open the publisher for the full story. Headlines may be delayed.'};
}
async function load(){
 const response=await fetch(FEED,{signal:AbortSignal.timeout(7000),redirect:'error',headers:{Accept:'application/rss+xml, application/xml, text/xml'}});
 if(!response.ok||!response.body)throw new Error('News source unavailable');
 const reader=response.body.getReader();let bytes=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES)throw new Error('News feed too large');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
 return parseMarketNews(Buffer.concat(chunks).toString('utf8'));
}
export async function readMarketNews(){
 if(cached&&Date.now()-Date.parse(cached.fetchedAt)<TTL)return cached;
 if(!pending)pending=load().then(result=>{cached=result;return result;}).finally(()=>{pending=null;});
 return pending;
}
