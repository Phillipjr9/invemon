import {useState} from 'react';
import Icon from './Icon';
export const adminGroups=[
 {title:'Start here',ids:['overview']},
 {title:'Customers & access',ids:['customers','staff','invitations']},
 {title:'Money & trading',ids:['deposits','withdrawals','orders','inventory','bank']},
 {title:'Website',ids:['team']},
 {title:'System & oversight',ids:['operations','deliveries','audit']},
];
export const workspaceDescriptions:Record<string,string>={overview:'Your queues and next steps',customers:'Find a customer; balances, profile, messages and support',staff:'Create customers and manage Admin access',invitations:'Create customers and send optional setup emails',deposits:'Monitor deposit settlement evidence',withdrawals:'Review requests and reserved funds',orders:'Inspect execution exceptions',inventory:'Manage shared inventory and pricing',bank:'Edit unpublished receiving instructions',team:'Publish genuine homepage team profiles',operations:'Check system configuration and readiness',deliveries:'Monitor and process queued email delivery',audit:'Inspect cross-workspace audit events'};
export default function AdminNavigation({sections,current,onSelect}:{sections:string[][];current:string;onSelect:(id:string)=>void}){
 const [query,setQuery]=useState('');
 const visible=sections.filter(([id,label])=>`${label} ${workspaceDescriptions[id]}`.toLowerCase().includes(query.trim().toLowerCase()));
 return <><label className="admin-mobile-workspace">Workspace<select aria-label="Choose administration workspace" value={current} onChange={e=>onSelect(e.target.value)}>{adminGroups.map(group=>{const items=sections.filter(([id])=>group.ids.includes(id));return items.length?<optgroup key={group.title} label={group.title}>{items.map(([id,label])=><option key={id} value={id}>{label}</option>)}</optgroup>:null;})}</select></label><nav aria-label="Administration"><label className="admin-nav-search">Find a tool<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Customers, pricing, email…" aria-label="Find administration tool"/></label>{adminGroups.map(group=>{const items=visible.filter(([id])=>group.ids.includes(id));return items.length?<div className="admin-nav-group" key={group.title} role="group" aria-label={group.title}><h2>{group.title}</h2>{items.map(([id,label,icon])=><button key={id} aria-current={current===id?'page':undefined} onClick={()=>{onSelect(id);setQuery('');}}><span aria-hidden="true"><Icon name={icon} size={18}/></span>{label}</button>)}</div>:null;})}{!visible.length&&<p role="status">No tools match. Try another search.</p>}</nav></>;
}
