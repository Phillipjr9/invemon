import {useEffect,useState} from 'react';
import {hasSensitiveLocation,loadOptionalTags,OPTIONAL_TAG_CHOICE_KEY,optionalTagsStarted,readOptionalTagChoice,saveOptionalTagChoice,type OptionalTagChoice} from '../services/optional-tags';
import './privacy-choices.css';

export default function PrivacyChoices(){
 const [choice,setChoice]=useState<OptionalTagChoice|null>(readOptionalTagChoice);
 const [open,setOpen]=useState(()=>readOptionalTagChoice()===null);
 const [error,setError]=useState('');
 useEffect(()=>{
  if(choice==='allowed')loadOptionalTags();
  const refresh=()=>{if(readOptionalTagChoice()==='allowed'&&!hasSensitiveLocation())loadOptionalTags();};
  window.addEventListener('hashchange',refresh);
  window.addEventListener('invemon:auth-link-sanitized',refresh);
  const sync=(event:StorageEvent)=>{
   if(event.key!==OPTIONAL_TAG_CHOICE_KEY&&event.key!==null)return;
   const next=readOptionalTagChoice();setChoice(next);
   // Scripts already executing cannot be reliably unloaded in place.
   if(next!=='allowed'&&optionalTagsStarted())window.location.reload();
   if(next===null)setOpen(true);
  };
  window.addEventListener('storage',sync);
  return()=>{window.removeEventListener('hashchange',refresh);window.removeEventListener('invemon:auth-link-sanitized',refresh);window.removeEventListener('storage',sync);};
 },[choice]);
 function choose(next:OptionalTagChoice){
  if(!saveOptionalTagChoice(next)){setError('Your choice could not be saved in this browser. If tags are already running, close this tab and clear this site’s data before continuing.');return;}
  setError('');setChoice(next);setOpen(false);
  // Reload to stop tags already running in this document after withdrawal.
  if(next==='rejected'&&optionalTagsStarted())window.location.reload();
 }
 return <>
  <button type="button" className="privacy-choices-toggle" onClick={()=>{setError('');setOpen(true);}} aria-expanded={open} aria-controls="privacy-choices-panel">Privacy choices</button>
  {open&&<section id="privacy-choices-panel" className="privacy-choices-panel" role="region" aria-label="Optional tag preferences">
   <h2>Your privacy choices</h2>
   <p>Optional Google Tag Manager tags may use cookies and collect information about how you use Invemon, including on account and administration pages. The tags are controlled by Invemon’s container settings.</p>
   <p>Choose whether to allow them in this browser. This is separate from account policies and essential account storage. You can change your choice at any time. <a href="#privacy">Read the Privacy Notice</a>.</p>
   {choice&&<p className="privacy-choice-current">Current choice: {choice==='allowed'?'allowed':'not allowed'}.</p>}
   {error&&<p role="alert">{error}</p>}
   <div className="privacy-choices-actions"><button type="button" onClick={()=>choose('rejected')}>Reject optional tags</button><button type="button" onClick={()=>choose('allowed')}>Allow optional tags</button>{choice&&<button type="button" onClick={()=>setOpen(false)}>Close</button>}</div>
  </section>}
 </>;
}
