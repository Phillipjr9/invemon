import {createContext,useContext,type ReactNode} from 'react';
// Server authorization is authoritative. This only controls prompts in the Admin UI.
export const SuperAdminContext=createContext(false);
export default function AdminPasswordGate({children,required=false}:{children:ReactNode;required?:boolean}){
 return useContext(SuperAdminContext)&&!required?null:<>{children}</>;
}
