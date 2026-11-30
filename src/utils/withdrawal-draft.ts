// Only the idempotency key and non-secret request details are stored in this tab.
// Never store a password or full destination details.
export type WithdrawalAttempt={requestKey:string;destination:string;amount:string};
const key=(userId:string)=>`invemon-withdrawal-attempt:${userId}`;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function readWithdrawalAttempt(userId:string|undefined):WithdrawalAttempt|null {
 if(!userId)return null;
 try{const v=JSON.parse(sessionStorage.getItem(key(userId))||'null');return v&&uuid.test(v.requestKey)&&uuid.test(v.destination)&&typeof v.amount==='string'&&v.amount.length<=79?v:null;}catch{return null;}
}
export function saveWithdrawalAttempt(userId:string|undefined,value:WithdrawalAttempt):boolean {
 if(!userId)return false;
 try{sessionStorage.setItem(key(userId),JSON.stringify(value));return true;}catch{return false;}
}
export function clearWithdrawalAttempt(userId:string|undefined):void {if(userId)try{sessionStorage.removeItem(key(userId));}catch{/* The same key remains safe to retry. */}}
