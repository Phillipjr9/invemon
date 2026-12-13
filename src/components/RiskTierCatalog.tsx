import {useState} from 'react';
import Icon from './Icon';
import './risk-tier-catalog.css';

type Tier = {id:string;name:string;icon:'shield'|'layers'|'chart';step:string};
const tiers:Tier[]=[
 {id:'tier-1',name:'Tier 1',icon:'shield',step:'Entry contribution level'},
 {id:'tier-2',name:'Tier 2',icon:'layers',step:'Higher contribution level'},
 {id:'tier-3',name:'Tier 3',icon:'chart',step:'Highest contribution level'},
];

/** Product design preview; qualification values and product allocation are not configured. */
export default function RiskTierCatalog(){
 const [selected,setSelected]=useState('');
 return <section className="db-card risk-tier-catalog" aria-labelledby="risk-tier-heading">
  <div className="db-card-head"><div><span className="risk-tier-eyebrow">CONTRIBUTION-BASED TIERS · DESIGN PREVIEW</span><h3 id="risk-tier-heading">Investment tiers</h3></div><span className="risk-tier-status">Not available to enroll</span></div>
  <p className="risk-tier-intro">Tier qualification is designed around a customer’s rolling net USD contributions: credited USD deposits minus completed USD withdrawals. The rolling 30-day total determines the tier; rolling 24-hour and 7-day totals provide contribution-progress views.</p>
  <div className="risk-tier-periods" aria-label="Qualification periods"><span><Icon name="clock" size={16}/><strong>24 hours</strong><small>Daily progress</small></span><span><Icon name="calendar" size={16}/><strong>7 days</strong><small>Weekly progress</small></span><span><Icon name="chart" size={16}/><strong>30 days</strong><small>Monthly tier basis</small></span></div>
  <p className="risk-tier-method-note">USD ledger contributions only. Other assets are excluded—not converted. Pending withdrawals, internal trades, and promotional credits are excluded. Admin-set thresholds are required before any tier can be assigned.</p>
  <div className="risk-tier-grid">{tiers.map(tier=><article className={`risk-tier-card${selected===tier.id?' is-selected':''}`} key={tier.id}>
   <div className="risk-tier-card-head"><span className="risk-tier-icon"><Icon name={tier.icon} size={20}/></span><span className="risk-tier-draft">Draft</span></div>
   <h4>{tier.name}</h4><p>{tier.step}</p>
   <dl><div><dt>Rolling 30-day threshold</dt><dd>Not configured</dd></div><div><dt>Current qualification</dt><dd>Not calculated</dd></div><div><dt>Target allocation</dt><dd>Not configured</dd></div></dl>
   <button type="button" className="db-btn ghost risk-tier-preview" aria-pressed={selected===tier.id} onClick={()=>setSelected(selected===tier.id?'':tier.id)}>{selected===tier.id?'Hide setup notes':'View setup notes'}</button>
   {selected===tier.id&&<div className="risk-tier-notes" role="region" aria-label={`${tier.name} setup notes`}><strong>Required before launch</strong><ul><li>Admin-configured, increasing 30-day USD thresholds.</li><li>Server-side rolling contribution totals with audit-safe ledger source data.</li><li>Approved eligible products, target allocations, and required disclosures.</li></ul></div>}
  </article>)}</div>
  <p className="risk-tier-disclaimer"><Icon name="lock" size={16}/>This design preview does not calculate eligibility, enroll customers, accept funds, place trades, or promise returns. Completed withdrawal records are operator attestations, not independent proof of payment.</p>
 </section>;
}
