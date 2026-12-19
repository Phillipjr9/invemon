import {useState} from 'react';
import AdvancedMarketChart from './AdvancedMarketChart';
import {SUPPORTED_FOREX_PAIRS} from '../services/paper-market-quotes';

type Pair=typeof SUPPORTED_FOREX_PAIRS[number];
const names:Record<Pair,string>={'EUR/USD':'Euro / US Dollar','GBP/USD':'British Pound / US Dollar','USD/JPY':'US Dollar / Japanese Yen','USD/CHF':'US Dollar / Swiss Franc','USD/CAD':'US Dollar / Canadian Dollar','AUD/USD':'Australian Dollar / US Dollar','NZD/USD':'New Zealand Dollar / US Dollar','USD/CNY':'US Dollar / Chinese Yuan','USD/MXN':'US Dollar / Mexican Peso','USD/INR':'US Dollar / Indian Rupee','USD/SGD':'US Dollar / Singapore Dollar','USD/HKD':'US Dollar / Hong Kong Dollar'};
const currencyCountry:Record<string,string>={EUR:'eu',USD:'us',GBP:'gb',JPY:'jp',CHF:'ch',CAD:'ca',AUD:'au',NZD:'nz',CNY:'cn',MXN:'mx',INR:'in',SGD:'sg',HKD:'hk'};
function PairFlags({pair}:{pair:Pair}){const [base,quote]=pair.split('/');return <span className="forex-pair-flags" aria-label={`${base} and ${quote} flags`}><img src={`/assets/forex-flags/${currencyCountry[base]}.svg`} alt=""/><img src={`/assets/forex-flags/${currencyCountry[quote]}.svg`} alt=""/></span>;}
export default function ForexDirectory(){
 const [selected,setSelected]=useState<Pair|null>(SUPPORTED_FOREX_PAIRS[0]??null);
 return <section className="forex-market-panel" aria-label="Forex pairs">
  <header className="forex-market-heading"><div><span className="forex-eyebrow">GLOBAL CURRENCY MARKETS</span><h2>Forex pairs</h2><p>Explore major and regional currency pairs with provider-sourced reference charts.</p></div><div className="forex-market-meta"><span className="forex-market-pulse" aria-hidden="true"/>{SUPPORTED_FOREX_PAIRS.length} tracked pairs</div></header>
  {selected&&<section className="forex-chart-panel" aria-label={`${selected} chart`}><div className="forex-chart-heading"><div className="forex-chart-pair"><PairFlags pair={selected}/><div><span>SELECTED PAIR</span><h3>{selected}</h3><p>{names[selected]}</p></div></div><label className="forex-chart-selector">Chart pair<select aria-label="Choose forex pair for chart" value={selected??''} onChange={event=>setSelected(event.target.value as Pair)}>{SUPPORTED_FOREX_PAIRS.map(pair=><option value={pair} key={pair}>{pair} · {names[pair]}</option>)}</select></label></div><AdvancedMarketChart key={selected} symbol={selected} name={names[selected]} type="forex"/></section>}
  <div className="forex-pair-grid">{SUPPORTED_FOREX_PAIRS.map(pair=><article className={`forex-pair-card${selected===pair?' is-selected':''}`} key={pair}><PairFlags pair={pair}/><div className="forex-pair-info"><strong>{pair}</strong><span>{names[pair]}</span></div><button type="button" className="forex-chart-button" aria-label={`View ${pair} chart`} aria-pressed={selected===pair} onClick={()=>setSelected(pair)}>{selected===pair?'Viewing':'View chart'}<span aria-hidden="true">↗</span></button></article>)}</div>
  <p className="forex-market-disclosure">Currency markets trade around the clock on weekdays. Provider coverage and quote freshness vary by pair. Charts are reference information; no forex orders are sent.</p>
 </section>;
}
