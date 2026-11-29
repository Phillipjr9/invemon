import {adminStatusLabel,adminStatusTone} from '../utils/admin-status';
export default function AdminStatus({value,fallback='Not reported'}:{value?:string|null;fallback?:string}){
 return <span className={`admin-state-badge admin-state-badge--${adminStatusTone(value||'')}`}><span className="admin-state-dot" aria-hidden="true"/>{value?adminStatusLabel(value):fallback}</span>;
}
