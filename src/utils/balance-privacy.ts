/** This browser-local preference is a display aid, not protection against someone with account access. */
export function balancePrivacy(userId:string|undefined):boolean {
 if(!userId)return false;
 try{return localStorage.getItem(`invemon-hide-balances:${userId}`)==='true';}catch{return false;}
}
