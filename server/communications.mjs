import {isAuthenticatedSuperAdmin} from './admin-roles.mjs';
import {HttpError,checkPassword} from './core.mjs';
import {customerId,requireCustomerScope} from './admin-customer-management.mjs';
import {attemptUserNotifications} from './notifications.mjs';
const text=(value,min,max)=>typeof value==='string'&&value.trim().length>=min&&value.length<=max;
export async function readNotices(sql,userId,staff=false){
 return staff?sql`SELECT id,title,body,active,revision,created_at FROM customer_notices WHERE user_id=${userId} ORDER BY created_at DESC,id DESC LIMIT 100`:
 sql`SELECT n.id,n.title,n.body,n.created_at FROM customer_notices n WHERE n.user_id=${userId} AND n.active AND NOT EXISTS(SELECT 1 FROM customer_notice_dismissals d WHERE d.notice_id=n.id AND d.user_id=${userId}) ORDER BY n.created_at DESC,n.id DESC LIMIT 100`;
}
export async function communicationView(sql,user,query={},staff=false){
 const userId=staff?query.customerId:user.id;
 if(staff)await requireCustomerScope(sql,user,userId);
 const threadId=query.threadId||null,before=query.before||null,threadsBefore=query.threadsBefore||null;
 if(threadId!==null&&!customerId(threadId)||before!==null&&!customerId(before)||threadsBefore!==null&&!customerId(threadsBefore))throw new HttpError(400,'Invalid conversation or message cursor.');
 const notices=await readNotices(sql,userId,staff);
 if(query.view==='notices')return {notices,limit:100};
 const threadRows=await sql`SELECT id,subject,status,revision,created_at,updated_at FROM communication_threads WHERE user_id=${userId} AND (${threadsBefore}::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM communication_threads WHERE id=${threadsBefore}::uuid AND user_id=${userId})) ORDER BY created_at DESC,id DESC LIMIT 101`;
 const threads=threadRows.slice(0,100),nextThreadCursor=threadRows.length>100?threads[99].id:null;
 if(!threadId)return {threads,notices,messages:[],thread:null,nextCursor:null,nextThreadCursor,limit:100};
 const selected=await sql`SELECT id,subject,status,revision,created_at,updated_at FROM communication_threads WHERE id=${threadId} AND user_id=${userId}`;
 if(!selected.length)throw new HttpError(404,'Conversation not found.');
 // Both the selected page and cursor anchor must be visible to this reader.
 const rows=await sql`SELECT id,actor_role,visibility,message,created_at FROM communication_messages
 WHERE thread_id=${threadId} AND (${staff} OR visibility='public') AND (${before}::uuid IS NULL OR (created_at,id)<(
  SELECT created_at,id FROM communication_messages WHERE id=${before}::uuid AND thread_id=${threadId} AND (${staff} OR visibility='public')
 )) ORDER BY created_at DESC,id DESC LIMIT 101`;
 const page=rows.slice(0,100);
 const nextCursor=rows.length>100?page[page.length-1].id:null;
 return {threads,notices,thread:selected[0],messages:page.reverse(),nextCursor,nextThreadCursor,limit:100};
}
export async function writeCommunication(sql,user,input,staff=false){
 const userId=staff?input.customerId:user.id;
 let role=null;if(staff)role=await requireCustomerScope(sql,user,userId);
 const actions=staff?['thread.create','message.send','thread.status','notice.publish','notice.withdraw']:['message.send','notice.dismiss'];
 if(!actions.includes(input.operation))throw new HttpError(403,'This communication operation is not allowed.');
 if(!customerId(input.requestId))throw new HttpError(400,'Provide a stable communication request ID.');
 const data={};
 if(staff){
  if(!text(input.reason,10,2000))throw new HttpError(400,'Provide an internal reason of 10–2,000 characters.');
  if(!isAuthenticatedSuperAdmin(user)&&!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password.');
  data.reason=input.reason.trim();
 }
 if(input.operation==='thread.create'){
  if(!text(input.subject,3,120)||!text(input.message,1,4000))throw new HttpError(400,'Use a subject of 3–120 characters and a message of 1–4,000 characters.');
  Object.assign(data,{subject:input.subject.trim(),message:input.message.trim(),visibility:'public'});
 }
 if(['message.send','thread.status'].includes(input.operation)){
  if(!customerId(input.threadId)||!Number.isInteger(input.revision)||input.revision<1)throw new HttpError(400,'Provide the conversation and loaded revision.');
  Object.assign(data,{threadId:input.threadId,revision:input.revision});
  if(input.operation==='message.send'){
   if(!text(input.message,1,4000))throw new HttpError(400,'Use a message of 1–4,000 characters.');
   if(!staff&&input.visibility&&input.visibility!=='public')throw new HttpError(403,'Internal notes are staff-only.');
   if(staff&&!['public','internal'].includes(input.visibility))throw new HttpError(400,'Select public reply or internal note.');
   Object.assign(data,{message:input.message.trim(),visibility:staff?input.visibility:'public'});
  }else{
   if(!['open','closed'].includes(input.status))throw new HttpError(400,'Select open or closed.');
   data.status=input.status;
  }
 }
 if(input.operation==='notice.publish'){
  if(!text(input.title,3,120)||!text(input.body,1,2000))throw new HttpError(400,'Use a title of 3–120 characters and notice text of 1–2,000 characters.');
  Object.assign(data,{title:input.title.trim(),body:input.body.trim()});
 }
 if(input.operation.startsWith('notice.')&&input.operation!=='notice.publish'){
  if(!customerId(input.noticeId))throw new HttpError(400,'Select a notice.');
  data.noticeId=input.noticeId;
  if(staff){if(!Number.isInteger(input.revision)||input.revision<1)throw new HttpError(400,'Provide the loaded notice revision.');data.revision=input.revision;}
 }
 try{await sql`SELECT commit_communication(${input.requestId}::uuid,${user.id}::uuid,${userId}::uuid,${input.operation},${JSON.stringify(data)}::jsonb,${staff},${role==='super_admin'})`;}
 catch(error){if(['40001','23505'].includes(error.code))throw new HttpError(409,'The conversation, notice or request details changed. Refresh and reconcile before retrying.');if(error.code==='P0002')throw new HttpError(404,'Conversation or notice not found.');if(error.code==='42501')throw new HttpError(403,'This communication operation is not permitted.');throw error;}
 if(staff&&(input.operation==='thread.create'||input.operation==='notice.publish'||input.operation==='message.send'&&data.visibility==='public'))await attemptUserNotifications(userId);
 return {saved:true,requestId:input.requestId,threadId:input.operation==='thread.create'?input.requestId:input.threadId||null,notice:'Saved securely. Email delivery is not guaranteed.'};
}
