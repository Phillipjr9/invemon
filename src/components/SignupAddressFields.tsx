import {useEffect,useRef,useState} from 'react';
import {addressFromGoogle,emptyAddress,type SignupAddress} from '../utils/address';
import {loadGooglePlaces,type PlaceSelectEvent} from '../services/google-places';
import {COUNTRIES} from '../services/auth';
import './signup-address.css';
export default function SignupAddressFields({onCountryChange}:{onCountryChange:(country:string)=>void}){
 const [address,setAddress]=useState<SignupAddress>(emptyAddress),[requested,setRequested]=useState(false),[status,setStatus]=useState(''),[attempt,setAttempt]=useState(0);
 const host=useRef<HTMLDivElement>(null),countryChange=useRef(onCountryChange);countryChange.current=onCountryChange;
 const key=String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY||'').trim();
 useEffect(()=>{if(!requested||!key)return;let active=true,selection=0;let widget:HTMLElement|undefined;
  setStatus('Loading Google address search…');
  void loadGooglePlaces(key).then(library=>{if(!active)return;widget=new library.PlaceAutocompleteElement();widget.setAttribute('aria-label','Search your address with Google');host.current?.replaceChildren(widget);
   widget.addEventListener('gmp-error',()=>{if(active)setStatus('Address search is unavailable. You can enter your address manually.');});
   widget.addEventListener('gmp-select',async event=>{const current=++selection;try{const place=(event as PlaceSelectEvent).placePrediction?.toPlace();if(!place)throw new Error();await place.fetchFields({fields:['addressComponents']});if(!active||current!==selection)return;const parsed=addressFromGoogle(place.addressComponents||[]);if(!parsed.line1&&!parsed.city)throw new Error();if(!COUNTRIES.includes(parsed.country)){setStatus('Please enter this address and choose its country manually.');return;}const {country:resolvedCountry,...fields}=parsed;setAddress(old=>({...fields,line2:old.line2}));countryChange.current(resolvedCountry);setStatus('Address filled. Review and edit every field, including the country, before continuing.');}catch{if(active&&current===selection)setStatus('Address details could not load. Please enter them manually.');}});
   setStatus('Search for your address, or enter it manually below.');
  }).catch(error=>{if(active)setStatus(error.message);});
  return()=>{active=false;selection++;widget?.remove();};
 },[requested,key,attempt]);
 const populated=Object.values(address).some(v=>v.trim());
 const fields:[keyof SignupAddress,string,string,number][]=[['line1','Street address','address-line1',200],['line2','Apartment, suite, etc. (optional)','address-line2',200],['city','City / town','address-level2',100],['region','State / province / region (if applicable)','address-level1',100],['postalCode','ZIP / postal code (if applicable)','postal-code',32]];
 return <fieldset className="signup-address"><legend>Residential address (optional)</legend><p>Use the country of residence selected above. Adding an address does not verify your identity or residence.</p>{key&&<><p>Google search is optional. Loading it connects to Google; searches are sent to Google under its <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a> and <a href="https://maps.google.com/help/terms_maps/" target="_blank" rel="noopener noreferrer">Maps terms</a>.</p><button type="button" className="login-back" onClick={()=>{setRequested(true);setAttempt(v=>v+1);}}> {requested?'Reload Google address search':'Use Google address search'}</button><div ref={host} className="signup-address-search"/></>}{status&&<p role="status">{status}</p>}<div className="signup-address-grid">{fields.map(([name,label,autoComplete,maxLength])=><div className="login-field" key={name}><label htmlFor={`signup-address-${name}`}>{label}</label><input id={`signup-address-${name}`} name={`address${name[0].toUpperCase()+name.slice(1)}`} value={address[name]} autoComplete={autoComplete} maxLength={maxLength} required={populated&&(name==='line1'||name==='city')} onChange={event=>setAddress(old=>({...old,[name]:event.target.value}))}/></div>)}</div><small>Manual entry always works. If you add an address, include a street address and city/town. Review local address formatting yourself.</small></fieldset>;
}
