import {headers,HttpError,fail} from './core.mjs';
import {requestId,logRequest} from './request-trace.mjs';
// Dispatch only exact, allowlisted paths. No dynamic import from request input,
// no redirect/rewrite of the body, and no shared authorization assumptions.
export function createApiRouter(routes){
 const handlers=new Map(Object.entries(routes).map(([name,handler])=>[`/api/${name}`,handler]));
 return async function router(req,res){
  const id=requestId(req),started=Date.now();
  let path='/api';
  try{
   // Set before dispatch so the header is present on success and on failure,
   // including the 404s raised below.
   if(typeof res.setHeader==='function')res.setHeader('X-Request-Id',id);
   const raw=req.url||'';
   if(!raw.startsWith('/')||raw.startsWith('//'))throw new HttpError(404,'API endpoint not found.');
   const url=new URL(raw,'https://internal.invalid');
   path=url.pathname;
   const handler=handlers.get(url.pathname);
   if(!handler)throw new HttpError(404,'API endpoint not found.');
   // Derive query parameters from the original URL, not the catch-all path
   // parameter Vercel adds. Repeated keys retain the usual array semantics.
   const query=Object.create(null);
   for(const key of new Set(url.searchParams.keys())){
    const values=url.searchParams.getAll(key);query[key]=values.length===1?values[0]:values;
   }
   req.query=query;
   const result=await handler(req,res);
   logRequest({id,method:req.method,path,status:res.statusCode??200,ms:Date.now()-started});
   return result;
  }catch(error){
   headers(res);res.setHeader('X-Request-Id',id);
   logRequest({id,method:req.method,path,status:error instanceof HttpError?error.status:500,ms:Date.now()-started,error});
   return fail(res,error);
  }
 };
}
