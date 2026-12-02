export const OPTIONAL_TAG_CHOICE_KEY = 'invemon-optional-tags-v1';
export const OPTIONAL_TAG_CONTAINER = 'GTM-NWXL9CFG';
export type OptionalTagChoice = 'allowed' | 'rejected';

let tagStarted = false;
export const optionalTagsStarted = () => tagStarted;

type GoogleWindow = Window & {
 dataLayer?: unknown[];
 gtag?: (...args: unknown[]) => void;
};

// Treat missing, invalid and inaccessible storage as no consent.
export function readOptionalTagChoice(): OptionalTagChoice | null {
 try {
  const value=window.localStorage.getItem(OPTIONAL_TAG_CHOICE_KEY);
  return value==='allowed'||value==='rejected'?value:null;
 } catch { return null; }
}
export function saveOptionalTagChoice(choice: OptionalTagChoice): boolean {
 try { window.localStorage.setItem(OPTIONAL_TAG_CHOICE_KEY,choice);return window.localStorage.getItem(OPTIONAL_TAG_CHOICE_KEY)===choice; }
 catch { return false; }
}
// Account verification/reset links can contain a one-use token in the hash.
// Wait until the account-link page has removed it before loading third-party JS.
export function hasSensitiveLocation(): boolean {
 const query=window.location.search.slice(1);
 const hashQuery=window.location.hash.split('?').slice(1).join('?');
 return [query,hashQuery].some(part=>{
  const params=new URLSearchParams(part);
  return ['token','access_token','id_token','code','session','password'].some(key=>params.has(key));
 });
}
export function loadOptionalTags(): boolean {
 if(readOptionalTagChoice()!=='allowed'||hasSensitiveLocation())return false;
 if(tagStarted||document.getElementById('invemon-gtm-container')){tagStarted=true;return true;}
 const googleWindow=window as GoogleWindow;
 googleWindow.dataLayer=googleWindow.dataLayer||[];
 // Preserve the provided gtag initialization as well as the standard GTM
 // container-start event. The container controls any actual configured tags.
 googleWindow.gtag=googleWindow.gtag||function(){ googleWindow.dataLayer!.push(arguments); };
 googleWindow.gtag('js',new Date());
 googleWindow.dataLayer.push({'gtm.start':Date.now(),event:'gtm.js'});
 const script=document.createElement('script');
 script.id='invemon-gtm-container';script.async=true;
 script.src=`https://www.googletagmanager.com/gtm.js?id=${OPTIONAL_TAG_CONTAINER}`;
 script.addEventListener('error',()=>script.remove(),{once:true});
 tagStarted=true;
 document.head.appendChild(script);
 return true;
}
