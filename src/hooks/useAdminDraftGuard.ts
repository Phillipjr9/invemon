import {useEffect} from 'react';
/** Shares dirty state with the Admin shell and protects browser reload/close. */
export function useAdminDraftGuard(dirty:boolean,onDirtyChange?: (dirty:boolean)=>void){
 useEffect(()=>{onDirtyChange?.(dirty);return()=>onDirtyChange?.(false);},[dirty,onDirtyChange]);
 useEffect(()=>{if(!dirty)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
}
