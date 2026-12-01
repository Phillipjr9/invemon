import PromotionRewards from '../components/PromotionRewards';
import SecureCorrespondence from '../components/SecureCorrespondence';
import AccountNotices from '../components/AccountNotices';
import PortfolioWorkspace from '../components/PortfolioWorkspace';
import AccountAvailability from '../components/AccountAvailability';
import LegalLinks from '../components/LegalLinks';
import './legal-page.css';
import InventoryTrading from '../components/InventoryTrading';
import AccountActivity,{useAccountInbox} from '../components/AccountActivity';
import {useEffect,useRef,useState} from 'react';
import {api} from '../services/api';
import {useLiveRefresh} from '../hooks/useLiveRefresh';
import {isLedgerBalances,type LedgerBalance} from '../utils/ledger-display';
import GoalsWorkspace from '../components/GoalsWorkspace';
import AssetDirectory from '../components/AssetDirectory';
import PlanningPages,{type PlanningSection} from '../components/PlanningPages';
import CryptoMarket, {type CryptoView} from '../components/CryptoMarket';
import type {InvestmentAccount} from '../components/Dialogs';
import LedgerActivity from '../components/LedgerRecords';
import ServerAccountTools from '../components/ServerAccountTools';
import Icon from '../components/Icon';
import {DashboardHeader,CommandPalette,type DashboardSection} from '../components/DashboardChrome';
import {Wordmark} from './HomePage';
import './funding-page.css';
import './dashboard.css';
import './dashboard-editorial.css';
import './account-dashboard.css';

const sections:{id:DashboardSection;label:string;icon:string}[]=[
 {id:'overview',label:'Overview',icon:'grid'},{id:'portfolio',label:'Portfolio',icon:'layers'},
 {id:'markets',label:'Markets',icon:'trend'},{id:'crypto',label:'Crypto',icon:'coins'},
 {id:'yield',label:'Yield & Income',icon:'percent'},{id:'autoinvest',label:'Auto-invest',icon:'repeat'},
 {id:'goals',label:'Goals',icon:'target'},{id:'activity',label:'Activity',icon:'list'},
 {id:'insights',label:'Insights',icon:'bulb'},{id:'settings',label:'Settings',icon:'settings'},
];
export default function AccountDashboard({account,onAccount,onBack,onLogin,onSignOut}:{account:InvestmentAccount|null;onAccount:(value:InvestmentAccount|null)=>void;onBack:()=>void;onLogin:()=>void;onSignOut:()=>void}){
 const inbox=useAccountInbox(account?.serverUserId);
 const [section,setSection]=useState<DashboardSection>(()=>{const value=new URLSearchParams(window.location.hash.split('?')[1]||'').get('section');return sections.find(s=>s.id===value)?.id||'overview';});
 const [hidden,setHidden]=useState(false),[command,setCommand]=useState(false),[more,setMore]=useState(false);
 const [chart,setChart]=useState('Performance'),[range,setRange]=useState('1M');
 const [tradingDirty,setTradingDirty]=useState(false);
 const [communicationsDirty,setCommunicationsDirty]=useState(false);
 const [settingsDirty,setSettingsDirty]=useState(false),[goalDirty,setGoalDirty]=useState(false);
 const mayLeave=()=>!(section==='portfolio'&&tradingDirty||section==='activity'&&communicationsDirty||section==='settings'&&settingsDirty||section==='goals'&&goalDirty)||window.confirm('Discard your unsaved changes?');
 const deposit=()=>{if(mayLeave())window.location.hash='funding';};
 const title=sections.find(s=>s.id===section)?.label||'Overview';
 const navigate=(next:DashboardSection)=>{if(next===section||mayLeave()){setSection(next);setMore(false);const hash=next==='overview'?'#dashboard':`#dashboard?section=${next}`;if(window.location.hash!==hash)window.location.hash=hash;window.scrollTo({top:0,behavior:'instant'});}};
 useEffect(()=>{const sync=()=>{if(window.location.hash.split('?')[0]!=='#dashboard')return;const value=new URLSearchParams(window.location.hash.split('?')[1]||'').get('section');const next=sections.find(s=>s.id===value)?.id||'overview';if(next!==section){if(mayLeave()){setSection(next);setMore(false);}else window.history.replaceState(null,'',`#dashboard?section=${section}`);}};window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);},[section,settingsDirty,goalDirty,communicationsDirty,tradingDirty]);
 const [balanceRevision,setBalanceRevision]=useState(0);
 const [balances,setBalances]=useState<LedgerBalance[]|null>(null),[balanceError,setBalanceError]=useState(false);
 const balanceGeneration=useRef(0);
 useEffect(()=>{try{setHidden(localStorage.getItem(`invemon-hide-balances:${account?.serverUserId}`)==='true');}catch{setHidden(false);}},[account?.serverUserId]);
 const setBalancePrivacy=(value:boolean)=>{setHidden(value);try{localStorage.setItem(`invemon-hide-balances:${account?.serverUserId}`,String(value));}catch{/* Optional display preference, never financial state. */}};
 const [cryptoView,setCryptoView]=useState<CryptoView>('all'),[favorites,setFavorites]=useState<string[]>([]);
 useEffect(()=>{let active=true;const generation=++balanceGeneration.current;setBalances(null);setBalanceError(false);if(account?.serverUserId)void api<{balances:LedgerBalance[]}>('balances').then(r=>{if(!isLedgerBalances(r.balances))throw new Error('Invalid balance response');if(active&&generation===balanceGeneration.current)setBalances(r.balances);}).catch(()=>{if(active&&generation===balanceGeneration.current)setBalanceError(true);});return()=>{active=false;balanceGeneration.current++;};},[account?.serverUserId,balanceRevision]);
 useLiveRefresh(async()=>{
  const generation=++balanceGeneration.current;
  try{const result=await api<{balances:LedgerBalance[]}>('balances');if(!isLedgerBalances(result.balances))throw new Error('Invalid balance response');if(generation===balanceGeneration.current){setBalances(result.balances);setBalanceError(false);}}
  catch{if(generation===balanceGeneration.current)setBalanceError(true);}
 },Boolean(account?.serverUserId)&&section==='overview');
 useEffect(()=>{try{const value:unknown=JSON.parse(localStorage.getItem(`invemon-crypto-favorites:${account?.serverUserId}`)||'[]');setFavorites(Array.isArray(value)?value.filter((v):v is string=>typeof v==='string'):[]);}catch{setFavorites([]);}},[account?.serverUserId]);
 const toggleFavorite=(id:string)=>setFavorites(previous=>{const next=previous.includes(id)?previous.filter(v=>v!==id):[...previous,id];try{localStorage.setItem(`invemon-crypto-favorites:${account?.serverUserId}`,JSON.stringify(next));}catch{/* Optional watchlist storage only. */}return next;});
 const usd=balances?.filter(b=>b.asset==='USD:BANK'&&b.decimals===2).reduce((sum,b)=>sum+BigInt(b.units),0n);
 const dollars=(value:bigint)=>{const n=value<0n?-value:value;return `${value<0n?'-':''}$${(n/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${(n%100n).toString().padStart(2,'0')}`;};
 const usdRows=balances?.filter(b=>b.asset==='USD:BANK'&&b.decimals===2);
 const reserved=usdRows?.every(b=>b.reservedUnits!==undefined)?usdRows.reduce((sum,b)=>sum+BigInt(b.reservedUnits!),0n):undefined;
 const unreserved=usdRows?.every(b=>b.unreservedUnits!==undefined)?usdRows.reduce((sum,b)=>sum+BigInt(b.unreservedUnits!),0n):undefined;
 const displayCash=(value:bigint|undefined)=>hidden?'••••••':value===undefined||balanceError?'—':dollars(value);
 const cash=hidden?'••••••':usd===undefined?'—':dollars(usd);
 const valued=balances!==null&&balances.every(b=>BigInt(b.units)===0n||b.asset==='USD:BANK'&&b.decimals===2);
 const metric=hidden?'••••••':valued&&usd!==undefined?dollars(usd):'—';
 const empty=(heading:string,copy:string)=><div className="account-empty"><Icon name="layers" size={26}/><h2>{heading}</h2><p>{copy}</p></div>;
 if(!account)return <main className="funding-page"><button className="account-brand" onClick={()=>{if(mayLeave())onBack();}}><Wordmark/></button><section className="funding-intro"><h1>Your next chapter.</h1><p>Sign in to your Invemon account.</p><button className="db-btn" onClick={onLogin}>Sign in</button></section></main>;
 return <div className="db-page-wrap db-editorial account-dashboard" onClick={event=>{
  if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  const anchor=(event.target as HTMLElement).closest('a');if(!anchor||anchor.target==='_blank')return;
  const href=anchor.getAttribute('href')||'';if(!href.startsWith('#'))return;
  if(href.split('?')[0]==='#dashboard'){event.preventDefault();const next=new URLSearchParams(href.split('?')[1]||'').get('section');navigate(sections.find(s=>s.id===next)?.id||'overview');}
  else if(!mayLeave())event.preventDefault();
 }}>
 <DashboardHeader account={account} section={section} hideBalances={hidden} notificationError={inbox.error} unreadCount={inbox.count} notifications={inbox.notices} readNotificationIds={inbox.readIds}
 onNavigate={navigate} onBackToWebsite={()=>{if(mayLeave())onBack();}} onOpenDeposit={deposit} onOpenTrade={()=>navigate('portfolio')} onTogglePrivacy={()=>setBalancePrivacy(!hidden)}
 onOpenCommand={()=>setCommand(true)} onSelectNotification={notice=>{void inbox.mark(notice.id);navigate('activity');}} onMarkAllRead={()=>{void inbox.mark();}} onOpenSupport={()=>{if(mayLeave())window.location.hash='support';}} onOpenProfile={()=>navigate('settings')} onSignOut={()=>{if(mayLeave())onSignOut();}}/>
 <div className="db-shell"><aside className="db-side" aria-label="Dashboard workspace navigation">
 <div className="db-side-heading">YOUR WORKSPACE</div><div className="db-side-account"><span>Personal investing</span><small>Your account</small></div>
 {sections.map((s,i)=><button key={s.id} className={`db-navbtn ${section===s.id?'active':''} ${i>3?'db-navbtn-secondary':''}`} aria-label={s.label} aria-current={section===s.id?'page':undefined} onClick={()=>navigate(s.id)}><Icon name={s.icon} size={18}/><span>{s.label}</span></button>)}
 <button className={`db-navbtn db-mobile-more ${more?'active':''}`} aria-label="More dashboard sections" aria-expanded={more} onClick={()=>setMore(v=>!v)}><Icon name="menu" size={18}/><span>More</span></button>
 {more&&<div className="db-more-panel" role="group" aria-label="More dashboard sections">{sections.slice(4).map(s=><button key={s.id} onClick={()=>navigate(s.id)}>{s.label}</button>)}</div>}
 <div className="db-side-yield-card"><Icon name="sprout" size={24}/><span>The longer view.</span><strong>Little by little.<br/>Over time.</strong><small>A plan for what matters to you.</small><button onClick={()=>navigate('goals')}>Explore your goals <Icon name="arrow" size={14}/></button></div>
 </aside><main className="db-main"><div className="db-subbar"><div><span className="db-subbar-crumb">YOUR WORLD. IN PERSPECTIVE. / {title.toUpperCase()}</span><h1>{section==='overview'?<>A little more perspective, <em>{account.name.split(' ')[0]}.</em></>:title}</h1><p className="db-subbar-description">{({overview:'Your balances, recent records and next steps.',portfolio:'Recorded balances and internal crypto trading, by asset and network.',markets:'Research stocks and funds. Listings are not account holdings.',crypto:'Explore crypto prices, market history and your watchlist.',goals:'Create goals and manage planned targets; funded progress is separate.',activity:'Follow your account events and posted ledger changes.',settings:'Manage your profile, security and preferences.',yield:'Income records and tracking availability.',autoinvest:'Recurring investment tools and availability.',insights:'Portfolio analysis and data availability.'})[section]}</p></div><div className="db-subbar-actions"><button className="db-btn ghost" onClick={()=>setCommand(true)}><Icon name="search" size={15}/> Quick Jump</button><a className="db-btn lime" href="#funding"><Icon name="plus" size={15}/> Deposit</a></div></div>
 <div className="db-content">{inbox.error&&<p role="alert">{inbox.error} <button className="db-btn" onClick={()=>void inbox.refresh()}>Retry notifications</button></p>}<AccountAvailability key={account.serverUserId} onBeforeNavigate={()=>true}/>
 <AccountNotices key={'notices:'+account.serverUserId}/>
 {section==='goals'?<GoalsWorkspace hidden={hidden} onDirtyChange={setGoalDirty}/>:section==='portfolio'?<><PortfolioWorkspace key={account.serverUserId} hidden={hidden} revision={balanceRevision} onRefresh={()=>setBalanceRevision(v=>v+1)}/><InventoryTrading onDirtyChange={setTradingDirty} hidden={hidden} onSettled={()=>setBalanceRevision(v=>v+1)}/></>:section==='activity'?<><SecureCorrespondence key={'messages:'+account.serverUserId} onDirtyChange={setCommunicationsDirty}/><AccountActivity hidden={hidden}/><LedgerActivity hidden={hidden}/></>:section==='markets'?<AssetDirectory/>:section==='crypto'?<CryptoMarket favorites={favorites} onToggleFavorite={toggleFavorite} view={cryptoView} onViewChange={setCryptoView}/>:section==='settings'?<div className="account-settings"><ServerAccountTools account={account} onAccount={onAccount} onSignedOut={onBack} onDirtyChange={setSettingsDirty} hideBalances={hidden} onHideBalancesChange={setBalancePrivacy}/></div>:section==='overview'?<>
 <section className="db-overview-stage" aria-label="Portfolio summary"><section className="db-card db-portfolio-chart" aria-label="Portfolio analytics"><div className="db-portfolio-heading"><span><i/> YOUR PORTFOLIO</span><span>ACCOUNT OVERVIEW</span></div><div className="db-portfolio-balance"><span>Total portfolio value</span><strong>{metric}</strong><div className="db-muted">{balanceError?'Balance unavailable. Please reload to retry.':balances===null?'Loading your balance…':valued?'Recorded account value':'Some assets require market valuation'}</div>{balanceError&&<button className="db-btn" onClick={()=>setBalanceRevision(v=>v+1)}>Retry balance</button>}</div>
 <details className="account-history-disclosure"><summary>Historical analytics · not connected</summary> <div className="db-card-head"><div className="db-seg" role="tablist" aria-label="Analytics mode">{['Performance','Contributions vs Growth','Passive Income'].map(t=><button role="tab" aria-selected={chart===t} className={chart===t?'selected':''} key={t} onClick={()=>setChart(t)}>{t}</button>)}</div><div className="db-seg" role="group" aria-label="Chart period">{['1D','1W','1M','1Y','ALL'].map(r=><button key={r} className={range===r?'selected':''} aria-pressed={range===r} onClick={()=>setRange(r)}>{r}</button>)}</div></div>
 <p className="account-analytics-note" role="note">Historical portfolio analytics are not connected. These tabs and periods select a view only; they do not load a historical series. Current ledger balances are shown separately.</p><div className="account-chart-empty" role="tabpanel" aria-label={`${chart}, ${range}`}>{empty(chart==='Performance'?'Performance analytics unavailable':chart==='Passive Income'?'Income analytics unavailable':'Contribution analytics unavailable','This historical view is unavailable. Missing analytics does not mean your recorded balance is zero.')}</div></details></section>
 <div className="db-cash-stack"><section className="db-cash-card" aria-label="Recorded cash balance"><div className="db-cash-card-top"><span>YOUR CASH ACCOUNT</span><Icon name="wallet" size={23}/></div><div className="db-cash-card-balance"><span>Recorded cash balance</span><strong>{cash}</strong><small>{balanceError?'Balance unavailable':balances===null?'Loading balance…':'USD · Recorded ledger total'}</small><dl className="account-cash-breakdown"><div><dt>Reserved</dt><dd>{displayCash(reserved)}</dd></div><div><dt>Unreserved</dt><dd>{displayCash(unreserved)}</dd></div></dl><small>Unreserved funds are not a withdrawal approval or an executable trade quote.</small></div><div className="db-cash-card-bottom"><span>A little today. More possibility tomorrow.</span><Icon name="sprout" size={26}/></div></section>
 <section className="db-card db-editorial-quick" aria-label="Quick actions"><div className="db-card-head"><h2>Move with intention.</h2><Icon name="external" size={15}/></div><div className="db-quick"><button onClick={deposit}><span className="db-quick-icon"><Icon name="plus" size={19}/></span>Add money</button>{[['Withdraw','arrow'],['Invest','trend'],['Swap','repeat'],['Sell','chart']].map(([label,icon])=><button key={label} onClick={()=>{if(label==='Withdraw'){if(mayLeave())window.location.hash='withdrawals';}else navigate('portfolio');}} title={label==='Withdraw'?'Open withdrawal requests':'Open internal crypto trading; eligibility checks apply'}><span className="db-quick-icon"><Icon name={icon} size={19}/></span>{label}</button>)}</div><button className="db-recurring-link" onClick={()=>navigate('autoinvest')}><span><Icon name="repeat" size={17}/><span>Small steps. Lasting habits.<small>Explore recurring investments</small></span></span><Icon name="arrow" size={16}/></button></section></div></section>
 <div className="db-grid"><div className="db-overview-section-title db-span-4"><div><span>THE BIGGER PICTURE</span><h2>Built around <em>your ambitions.</em></h2></div><button className="db-btn ghost" onClick={()=>navigate('insights')}>Portfolio insights <Icon name="arrow" size={15}/></button></div>
 {['Monthly auto-invest','Annual passive income','Goals on track','Allocation health'].map(label=><section className="db-card db-summary-kpi" key={label}><div className="db-kpi"><span>{label}</span><strong>{hidden?'••••••':'—'}</strong><small>Not available yet</small></div></section>)}
 <section className="db-card db-span-2"><div className="db-card-head"><h2>Asset allocation</h2></div>{empty('Allocation analytics unavailable','Allocation requires recorded positions and supported valuations. This panel does not infer holdings from the asset directory.')}</section>
 <section className="db-card db-span-2"><div className="db-card-head"><h2>Top holdings</h2><button className="db-btn ghost" onClick={()=>navigate('portfolio')}>Full portfolio</button></div>{empty('Holdings summary unavailable','This summary is not connected to recorded positions. View Portfolio for exact ledger asset balances.')}</section>
 <PromotionRewards hiddenAmount={hidden}/><LedgerActivity hidden={hidden} compact/></div>
 </>:<PlanningPages key={section} section={section as PlanningSection} hidden={hidden} onNavigate={navigate} onDeposit={deposit}/>}
 </div></main></div><footer className="db-editorial-footer account-full-footer" aria-label="Invemon platform footer"><div className="db-editorial-footer-top"><button className="account-brand" onClick={()=>{if(mayLeave())onBack();}} aria-label="Invemon home"><Wordmark/></button><span>Invest with perspective.</span><button onClick={()=>navigate('settings')}>Account settings</button><a href="#funding">Deposits &amp; payment history</a><a href="#support">Need a hand? <Icon name="arrow" size={16}/></a></div><details className="account-footer-disclosure"><summary>Account links &amp; help</summary><div className="account-footer-links"><div><strong>Your account</strong><a href="#withdrawals">Withdrawals &amp; destinations</a><button onClick={()=>navigate('portfolio')}>Portfolio</button><button onClick={()=>navigate('activity')}>Activity</button><button onClick={()=>navigate('settings')}>Profile &amp; security</button></div><div><strong>Explore</strong><button onClick={()=>navigate('markets')}>Stocks &amp; funds</button><button onClick={()=>navigate('crypto')}>Crypto assets</button><button onClick={()=>navigate('insights')}>Insights</button></div><div><strong>Here to help</strong><a href="#support">Contact support</a><button onClick={()=>{if(mayLeave())onBack();}}>Visit our website</button><button onClick={()=>{if(mayLeave())onSignOut();}}>Sign out</button></div></div></details><p>Investing involves risk, including loss of principal. Market data is not a guarantee of execution or future returns. Asset listings are separate from your holdings. Deposit, withdrawal and internal-trading availability is checked by the server in each flow. Stock execution, recurring investing and portfolio analysis are not enabled.</p><LegalLinks/><div className="db-editorial-footer-bottom"><span>© {new Date().getFullYear()} Invemon. A longer-term perspective.</span><button onClick={()=>{if(mayLeave())onBack();}}>Back to website <Icon name="arrow" size={16}/></button></div></footer>
 <CommandPalette open={command} onClose={()=>setCommand(false)} items={sections.map(s=>({id:s.id,group:'Sections' as const,title:s.label,subtitle:'Go to '+s.label,icon:s.icon,onSelect:()=>{navigate(s.id);setCommand(false);}}))}/>
 </div>;
}
