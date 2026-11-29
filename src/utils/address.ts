export type SignupAddress={line1:string;line2:string;city:string;region:string;postalCode:string};
export const emptyAddress:SignupAddress={line1:'',line2:'',city:'',region:'',postalCode:''};
export type AddressComponent={longText?:string;shortText?:string;types:string[]};
/** Store editable address text only, never coordinates or a provider place record. */
export function addressFromGoogle(components:AddressComponent[]){
 const part=(type:string,short=false)=>{const c=components.find(c=>c.types.includes(type));return (short?c?.shortText:c?.longText)||c?.longText||'';};
 return {line1:[part('street_number'),part('route')].filter(Boolean).join(' ')||part('premise'),line2:'',city:part('locality')||part('postal_town')||part('sublocality_level_1')||part('administrative_area_level_2'),region:part('administrative_area_level_1'),postalCode:[part('postal_code'),part('postal_code_suffix')].filter(Boolean).join('-'),country:part('country')};
}
