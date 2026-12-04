import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../services/api';

type Phone={label:string;number:string};
type Settings={numbers:Phone[];revision:number;canEdit:boolean};
export default function ChatContactNumbers({onDirtyChange}:{onDirtyChange:(dirty:boolean)=>void}){
 const [settings,setSettings]=useState<Settings|null>(null),[draft,setDraft]=useState<Phone[]>([]),[reason,setReason]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const dirty=!!settings&&(JSON.stringify(draft)!==JSON.stringify(settings.numbers)||Boolean(reason));
 useEffect(()=>{onDirtyChange(dirty);return()=>onDirtyChange(false);},[dirty,onDirtyChange]);
 async function load(){setBusy(true);setError('');try{const result=await api<Settings>('support?view=contact-numbers');if(!Array.isArray(result.numbers))throw new Error('Contact numbers are unavailable.');setSettings(result);setDraft(result.numbers);setReason('');}catch(e){setError(e instanceof Error?e.message:'Contact numbers are unavailable.');}finally{setBusy(false);}}
 useEffect(()=>{void load();},[]);
 async function save(e:FormEvent){e.preventDefault();if(!settings||busy)return;setBusy(true);setError('');setNotice('');try{const result=await api<{numbers:Phone[];revision:number}>('support','POST',{action:'contact-numbers',revision:settings.revision,numbers:draft,reason});setSettings({...settings,...result});setDraft(result.numbers);setReason('');setNotice('Contact numbers saved.');}catch(e){setError((e instanceof Error?e.message:'Unable to save numbers.')+' Reload and reconcile before retrying.');}finally{setBusy(false);}}
 const update=(index:number,field:keyof Phone,value:string)=>setDraft(old=>old.map((p,i)=>i===index?{...p,[field]:value}:p));
 return <section className="support-contact" aria-label="Contact numbers">
  <h2>Contact numbers</h2>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {!settings&&!error&&<p role="status">Loading contact details…</p>}
  {settings&&<>{settings.numbers.length?<ul className="chat-phone-list">{settings.numbers.map((p,i)=><li key={i}><strong>{p.label}</strong> <a href={'tel:'+p.number.replace(/[^+\d]/g,'')}>{p.number}</a></li>)}</ul>:<p>No phone numbers have been published.</p>}
  {settings.canEdit&&<details><summary>Manage contact numbers</summary><p>Only publish numbers you own and have verified. Customers will see them here. Up to five numbers.</p><form className="support-form" onSubmit={save}>
   {draft.map((p,i)=><div className="chat-phone-edit" key={i}><label>Label<input required maxLength={50} value={p.label} onChange={e=>update(i,'label',e.target.value)}/></label><label>Phone number<input type="tel" required maxLength={26} value={p.number} onChange={e=>update(i,'number',e.target.value)}/></label><button type="button" className="db-btn" onClick={()=>setDraft(old=>old.filter((_,n)=>n!==i))}>Remove</button></div>)}
   <button className="db-btn" type="button" disabled={busy||draft.length>=5} onClick={()=>setDraft(old=>[...old,{label:'',number:''}])}>Add number</button>
   <label>Reason for change<textarea required minLength={10} maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)}/></label><button className="db-btn" disabled={busy||!dirty}>Save numbers</button>
  </form><button className="db-btn" type="button" disabled={busy} onClick={()=>{if(!dirty||window.confirm('Discard contact number changes?'))void load();}}>Reload numbers</button></details>}</>}
  {!settings&&error&&<button type="button" className="db-btn" disabled={busy} onClick={()=>void load()}>Retry contact details</button>}
 </section>;
}
