export type FundingStatus={status:string;provider_status:string|null;reconciliation_status:string;credited:boolean};
const reported:Record<string,string>={waiting:'Waiting for payment',confirming:'Confirming',confirmed:'Confirmed',sending:'Sending',partially_paid:'Partially paid',finished:'Finished',failed:'Failed',expired:'Expired',refunded:'Refunded'};
export function fundingStatus(p:FundingStatus):{label:string;provider:string;detail:string}{
 const provider=p.provider_status?reported[p.provider_status]||'Other update':'No update recorded';
 if(p.credited)return {label:'Credit recorded in account ledger',provider,detail:'A ledger credit is recorded. Provider updates are not independent proof of custody.'};
 if(p.status==='finished')return {label:'Credit record requires reconciliation',provider,detail:'A completed request has no linked ledger credit. Contact support with the reference.'};
 if(p.status==='needs_review'||['pending_provider_refetch','provider_verified'].includes(p.reconciliation_status))return {label:'Requires reconciliation',provider,detail:'No ledger credit is recorded. Contact support with the reference if this does not resolve.'};
 if(p.provider_status==='finished')return {label:'Provider reported completion · credit not recorded',provider,detail:'The provider report is not a ledger credit. Reconciliation is required before a credit can be recorded.'};
 if(p.provider_status==='failed'||p.provider_status==='expired'||p.provider_status==='refunded')return {label:'No credit recorded',provider,detail:'The provider reported an update; contact support if you sent funds.'};
 const labels:Record<string,string>={creating:'Request started',waiting:'Awaiting payment',failed:'Request failed',expired:'Request expired'};
 return {label:labels[p.status]||'Status unavailable',provider,detail:'No ledger credit is recorded yet.'};
}
