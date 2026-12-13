import {useEffect,useRef,useState} from 'react';
import {addressFromGoogle,emptyAddress,type SignupAddress} from '../utils/address';
import {loadGooglePlaces,type PlaceSelectEvent,type PlaceAutocomplete} from '../services/google-places';
import {COUNTRIES} from '../services/auth';
import './signup-address.css';

export default function SignupAddressFields({onCountryChange}:{onCountryChange:(country:string)=>void}){
 const [address,setAddress]=useState<SignupAddress>(emptyAddress),[searchReady,setSearchReady]=useState(false),[manual,setManual]=useState(false),[status,setStatus]=useState('');
 const host=useRef<HTMLDivElement>(null),widget=useRef<PlaceAutocomplete|null>(null),manualTouched=useRef(false),selectionVersion=useRef(0),countryChange=useRef(onCountryChange);
 countryChange.current=onCountryChange;
 const key=String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY||'').trim();
 useEffect(()=>{
  if(!key){setStatus('Address search is unavailable. Please enter your address manually.');return;}
  let active=true;
  void loadGooglePlaces(key).then(library=>{
   // Never replace an address field the customer has already started using.
   if(!active)return;
   const search=new library.PlaceAutocompleteElement();widget.current=search;
   search.setAttribute('aria-label','Street address');
   search.setAttribute('placeholder','Start typing your street address');
   search.setAttribute('maxlength','200');
   const sync=()=>{selectionVersion.current++;setAddress(old=>({...old,line1:search.value||''}));};
   search.addEventListener('input',sync);
   search.addEventListener('change',sync);
   search.addEventListener('gmp-error',()=>{
    // A 403 from places.googleapis.com means the Maps key is valid enough to
    // load the script but the project is not permitted to call Places. The
    // usual causes are Places API (New) not enabled, or billing not linked to
    // that project. Neither is fixable in code, so the reason is logged for
    // whoever operates the Google Cloud project.
    console.warn('[invemon] address search rejected by Google. Check that Places API (New) is enabled and billing is linked to the Maps key project.');
    if(active){selectionVersion.current++;manualTouched.current=true;setAddress(old=>({...old,line1:search.value||''}));setManual(true);setStatus('Address search is unavailable. Continue entering your address manually.');}
   });
   search.addEventListener('gmp-select',async event=>{
    const current=++selectionVersion.current,query=search.value;
    try{
     const place=(event as PlaceSelectEvent).placePrediction?.toPlace();if(!place)throw new Error();
     await place.fetchFields({fields:['addressComponents']});
     if(!active||current!==selectionVersion.current||search.value!==query)return;
     const parsed=addressFromGoogle(place.addressComponents||[]);
     if(!parsed.line1||!parsed.city||!COUNTRIES.includes(parsed.country))throw new Error();
     const {country:resolvedCountry,...fields}=parsed;
     search.value=fields.line1;
     setAddress(old=>({...fields,line2:old.line2}));countryChange.current(resolvedCountry);
     setStatus('Address filled. Review and edit every field, including the country, before continuing.');
    }catch{if(active&&current===selectionVersion.current)setStatus('Address details could not load. Please complete the address manually.');}
   });
   if(manualTouched.current){setManual(true);setStatus('Address search is ready. Continue manually or switch to address search.');}
   setSearchReady(true);
  }).catch(error=>{
   // Surface the cause. A silently swallowed loader failure is what made this
   // impossible to diagnose: the customer saw "could not load" with no clue
   // whether it was the key, a restriction, or the network.
   console.warn('[invemon] address search failed to load', error?.message || error);
   if(active)setStatus('Address search could not load. Please enter your address manually.');
  });
  return()=>{active=false;selectionVersion.current++;widget.current?.remove();widget.current=null;};
 },[key]);
 useEffect(()=>{
  const search=widget.current;
  if(!searchReady||manual||!search||!host.current)return;
  host.current.replaceChildren(search);
  // FormData is also used for Google signup, so preserve unselected free text.
  const form=host.current.closest('form');
  const syncForm=(event:Event)=>{(event as FormDataEvent).formData.set('addressLine1',search.value||'');};
  form?.addEventListener('formdata',syncForm);
  return()=>{form?.removeEventListener('formdata',syncForm);search.remove();};
 },[searchReady,manual]);
 const useManual=()=>{selectionVersion.current++;manualTouched.current=true;setAddress(old=>({...old,line1:widget.current?.value??old.line1}));setManual(true);setStatus('Enter your address manually.');};
 const useSearch=()=>{if(!widget.current)return;selectionVersion.current++;widget.current.value=address.line1;setManual(false);setStatus('Address search ready. Review your address before continuing.');};
 const populated=Object.values(address).some(v=>v.trim());
 const fields:[keyof SignupAddress,string,string,number][]=[['line2','Apartment, suite, etc. (optional)','address-line2',200],['city','City / town','address-level2',100],['region','State / province / region (if applicable)','address-level1',100],['postalCode','ZIP / postal code (if applicable)','postal-code',32]];
 return <fieldset className="signup-address">
  <legend>Residential address (optional)</legend>
  <p>Use the country of residence selected above. Adding an address does not verify your identity or residence.</p>
  {key&&<p>Google address search loads when this form opens. Typing in the address field sends your search to Google under its <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a> and <a href="https://maps.google.com/help/terms_maps/" target="_blank" rel="noopener noreferrer">Maps terms</a>.</p>}
  <div className="signup-address-grid">
   <div className="login-field">
    {searchReady&&!manual ? <><label>Street address</label><div ref={host} className="signup-address-search"/><input type="hidden" name="addressLine1" value={address.line1}/><button type="button" className="login-back" onClick={useManual}>Enter address manually</button></> : <><label htmlFor="signup-address-line1">Street address</label><input id="signup-address-line1" name="addressLine1" value={address.line1} autoComplete="address-line1" maxLength={200} required={populated} onFocus={()=>{manualTouched.current=true;}} onChange={event=>{manualTouched.current=true;setAddress(old=>({...old,line1:event.target.value}));}} />{searchReady&&manual&&<button type="button" className="login-back" onClick={useSearch}>Use address search</button>}</>}
   </div>
   {fields.map(([name,label,autoComplete,maxLength])=><div className="login-field" key={name}><label htmlFor={`signup-address-${name}`}>{label}</label><input id={`signup-address-${name}`} name={`address${name[0].toUpperCase()+name.slice(1)}`} value={address[name]} autoComplete={autoComplete} maxLength={maxLength} required={populated&&name==='city'} onChange={event=>setAddress(old=>({...old,[name]:event.target.value}))}/></div>)}
  </div>
  {status&&<p role="status">{status}</p>}
  <small>Manual entry always works. If you add an address, include your street address and city/town. Review local address formatting yourself.</small>
 </fieldset>;
}
