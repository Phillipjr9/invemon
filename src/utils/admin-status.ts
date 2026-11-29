/** Presentation only: never use formatted labels to authorize financial actions. */
export function adminStatusLabel(value:string){
 const labels:Record<string,string>={not_final:'Not final',dispatch_pending:'Awaiting dispatch',retry_required:'Retry required',approved:'Approved — not paid',credited:'Ledger credited',finished:'Provider finished',held:'Funds held',consumed:'Funds consumed',released:'Funds released'};
 return labels[value]||value.replace(/[_-]+/g,' ').replace(/^./,c=>c.toUpperCase());
}
export function adminStatusTone(value:string):'neutral'|'warning'|'danger'|'success'{
 if(['failed','error','rejected','expired','mismatch'].includes(value))return 'danger';
 if(['not_final','pending','processing','reviewing','uncertain','dispatch_pending','retry_required','held','approved'].includes(value))return 'warning';
 if(['credited','accepted','active','verified'].includes(value))return 'success';
 return 'neutral';
}
