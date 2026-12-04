import {isAuthenticatedSuperAdmin} from '../admin-roles.mjs';
import {headers,guard,db,session,body,rateLimit,checkPassword,HttpError,fail,sha} from '../core.mjs';
import {requireAdmin} from '../admin-roles.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
function text(value,min,max,label){if(typeof value!=='string'||value.trim().length<min||value.length>max)throw new HttpError(400,`${label} must be ${min}–${max} characters.`);return value.trim();}
const domains={linkedin:['linkedin.com','www.linkedin.com'],instagram:['instagram.com','www.instagram.com'],facebook:['facebook.com','www.facebook.com'],x:['x.com','www.x.com','twitter.com','www.twitter.com']};
function url(value,kind){
 if(value==='')return '';
 try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||u.hostname.includes(':')||!u.hostname.includes('.')||/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(u.hostname)||/^172\.(1[6-9]|2\d|3[01])\./.test(u.hostname)||/\.(local|internal|localhost)$/.test(u.hostname)||/^\d+(\.\d+){3}$/.test(u.hostname)||domains[kind]&&!domains[kind].includes(u.hostname)||value.length>1000)throw new Error();return u.href;}
 catch{throw new HttpError(400,`Use a public HTTPS ${kind} URL without credentials or a port.`);}
}
function image(value){
 if(typeof value!=='string'||!value.trim())throw new HttpError(400,'Provide a portrait.');
 if(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)&&value.length<=64000){
  const [,type,encoded]=value.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/),bytes=Buffer.from(encoded,'base64');
  if(type==='jpeg'&&bytes.subarray(0,3).equals(Buffer.from([255,216,255]))||type==='png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||type==='webp'&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return value;
  throw new HttpError(400,'Portrait content does not match its image type.');
 }
 if(/^\/assets\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp)$/.test(value)&&!value.includes('..'))return value;
 return url(value,'portrait');
}
export function teamInput(input){
 const links={};for(const kind of ['website','linkedin','instagram','facebook','x']){const value=input.links?.[kind]||'';if(typeof value!=='string')throw new HttpError(400,'Invalid social link.');if(value)links[kind]=url(value,kind);}
 if(!Number.isInteger(input.sortOrder)||input.sortOrder<0||input.sortOrder>9999||typeof input.published!=='boolean')throw new HttpError(400,'Provide a display order from 0 to 9999 and publication status.');
 if(input.published&&input.rightsConfirmed!==true)throw new HttpError(400,'Confirm the actual team affiliation and permission to publish the portrait and profile.');
 return {name:text(input.name,2,100,'Name'),role:text(input.role,2,100,'Role'),bio:text(input.bio,10,700,'Biography'),image:image(input.image),imageCredit:text(input.imageCredit,2,250,'Image credit'),links,sortOrder:input.sortOrder,published:input.published};
}
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','POST']);const sql=db();
  if(req.method==='GET'&&req.query?.manage!=='true'){
   const members=await sql`SELECT id,name,role,bio,image,image_credit,links,sort_order FROM homepage_team WHERE published ORDER BY sort_order,name,id LIMIT 50`;
   return res.status(200).json({members});
  }
  const user=await session(req);requireAdmin(user,{superOnly:true});await rateLimit(req,`homepage-team-${user.id}`,req.method==='GET'?90:15);
  if(req.method==='GET')return res.status(200).json({members:await sql`SELECT * FROM homepage_team ORDER BY sort_order,name,id LIMIT 50`,events:await sql`SELECT request_id,profile_id,actor_id,revision,published,reason,created_at FROM homepage_team_events ORDER BY created_at DESC,request_id DESC LIMIT 50`,limit:50});
  const input=body(req,80000);
  if(!uuid(input.id)||!uuid(input.requestId)||!Number.isInteger(input.revision)||input.revision<0)throw new HttpError(400,'Provide profile ID, request ID and revision.');
  const data=teamInput(input),reason=text(input.reason,5,500,'Change reason');
  if(!isAuthenticatedSuperAdmin(user)&&!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password to publish team changes.');
  const hash=sha(JSON.stringify({id:input.id,revision:input.revision,data,reason}));
  try{const rows=await sql`SELECT save_homepage_team(${input.requestId}::uuid,${input.id}::uuid,${user.id}::uuid,${input.revision},${hash},${JSON.stringify(data)}::jsonb,${reason}) AS revision`;return res.status(200).json({id:input.id,revision:rows[0].revision});}
  catch(error){if(error.code==='40001')throw new HttpError(409,'The profile changed or this retry differs. Refresh and review before saving.');if(error.code==='54000')throw new HttpError(409,'The directory retains up to 50 profiles. Edit an existing profile or ask your operator to expand capacity.');throw error;}
 }catch(error){return fail(res,error);}
}
