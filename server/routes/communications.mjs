import {db,headers,guard,session,body,rateLimit,fail} from '../core.mjs';
import {communicationView,writeCommunication} from '../communications.mjs';
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','POST']);const user=await session(req),sql=db();
  await rateLimit(req,`communications-${user.id}`,req.method==='GET'?120:20);
  if(req.method==='GET')return res.status(200).json(await communicationView(sql,user,req.query||{},false));
  return res.status(200).json(await writeCommunication(sql,user,body(req),false));
 }catch(error){return fail(res,error);}
}
