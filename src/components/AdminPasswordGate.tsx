import {createContext,type ReactNode} from 'react';
// Server authorization is authoritative. This only controls prompts in the Admin UI.
export const SuperAdminContext=createContext(false);
export default function AdminPasswordGate(_props:{children:ReactNode;required?:boolean}){
 // Admin actions rely on the authenticated admin session and server-side role/permission checks.
 return null;
}
