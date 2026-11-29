import {useEffect} from 'react';
/** Report a draft to its parent and guard browser reload/close. */
export function useUnsavedChanges(dirty:boolean,onDirtyChange?:(dirty:boolean)=>void){
 useEffect(()=>{onDirtyChange?.(dirty);return()=>onDirtyChange?.(false);},[dirty,onDirtyChange]);
 useEffect(()=>{if(!dirty)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
}
