type Place={addressComponents?:import('../utils/address').AddressComponent[];fetchFields:(options:{fields:string[]})=>Promise<unknown>};
export type PlaceSelectEvent=Event&{placePrediction?:{toPlace:()=>Place}};
export type PlaceAutocomplete=HTMLElement&{value:string};
export type PlacesLibrary={PlaceAutocompleteElement:new(options?:Record<string,unknown>)=>PlaceAutocomplete};
type MapsWindow=Window&{google?:{maps?:{importLibrary:(library:string)=>Promise<PlacesLibrary>}};invemonPlacesReady?:()=>void};
let loading:Promise<PlacesLibrary>|null=null;
export function loadGooglePlaces(key:string):Promise<PlacesLibrary>{
 if(loading)return loading;
 const w=window as MapsWindow;
 loading=new Promise<PlacesLibrary>((resolve,reject)=>{
  const existing=w.google?.maps?.importLibrary;if(existing){existing('places').then(resolve,reject);return;}
  const script=document.createElement('script');let timer:ReturnType<typeof setTimeout>;
  const fail=()=>{clearTimeout(timer);script.remove();delete w.invemonPlacesReady;reject(new Error('Address search could not load. Please enter your address manually.'));};
  w.invemonPlacesReady=()=>{clearTimeout(timer);delete w.invemonPlacesReady;const maps=w.google?.maps;if(!maps){fail();return;}maps.importLibrary('places').then(resolve,reject);};
  script.src=`https://maps.googleapis.com/maps/api/js?${new URLSearchParams({key,v:'weekly',loading:'async',callback:'invemonPlacesReady'})}`;script.async=true;script.onerror=fail;timer=setTimeout(fail,15000);document.head.append(script);
 }).catch(error=>{loading=null;throw error;});
 return loading;
}
