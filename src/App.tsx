import {SuperAdminContext} from './components/AdminPasswordGate';
import PrivacyChoices from './components/PrivacyChoices';
import MessageNotifications from './components/MessageNotifications';
import PolicyAcceptance from './components/PolicyAcceptance';
import ErrorBoundary from './components/ErrorBoundary';
import RouteFallback from './components/RouteFallback';
import {lazy, Suspense, useEffect, useState} from 'react';
import ThemeToggle from './components/ThemeToggle';
import { type InvestmentAccount } from './components/Dialogs';
import HomePage from './pages/HomePage';
import { SERVER_ACCOUNTS, api, accountAction } from './services/api';
import {LOCAL_DASHBOARD_PREVIEW, LOCAL_PREVIEW_ACCOUNT} from './services/local-dashboard-preview';

// Routes are split so the landing page never downloads the admin console,
// statement renderer or crypto workspaces. Each import is its own chunk.
const LegalPage = lazy(() => import('./pages/LegalPage'));
const WithdrawalsPage = lazy(() => import('./pages/WithdrawalsPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const FundingPage = lazy(() => import('./pages/FundingPage'));
const SupportPage = lazy(() => import('./pages/SupportPage'));
const AccountLinkPage = lazy(() => import('./pages/AccountLinkPage'));
const AccountDashboard = lazy(() => import('./pages/AccountDashboard'));
const ServerAuthPage = lazy(() => import('./pages/ServerAuthPage'));

type View = 'policies' | 'home' | 'admin-login' | 'signup' | 'login' | 'dashboard' | 'emails' | 'reset' | 'verify' | 'support' | 'funding' | 'admin' | 'withdrawals' | 'terms' | 'privacy' | 'risk' | 'funding-conditions';
const getView = (): View => {
  const path = window.location.hash.slice(1).split('?')[0];
  if(path === 'deposit') return 'funding';
  return ['policies', 'admin-login', 'signup', 'login', 'dashboard', 'emails', 'reset', 'verify', 'support', 'funding', 'admin', 'withdrawals', 'terms', 'privacy', 'risk', 'funding-conditions'].includes(path) ? path as View : 'home';
};
export default function App() {
  const [view, setView] = useState<View>(()=>LOCAL_DASHBOARD_PREVIEW?'dashboard':getView());
  const [sessionReady, setSessionReady] = useState(!SERVER_ACCOUNTS || LOCAL_DASHBOARD_PREVIEW);
  const [sessionError, setSessionError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [account, setAccount] = useState<InvestmentAccount | null>(() => {
    if (LOCAL_DASHBOARD_PREVIEW) return LOCAL_PREVIEW_ACCOUNT;
    if (SERVER_ACCOUNTS) return null;
    try { return JSON.parse(localStorage.getItem('invemon-account') || 'null'); } catch { return null; }
  });
  useEffect(() => {
    if (!SERVER_ACCOUNTS || LOCAL_DASHBOARD_PREVIEW) return;
    let active = true;
    api<{account: InvestmentAccount | null}>('account').then(result => { if (active) setAccount(result.account); }).catch(err => { if (active) setSessionError(err.message); }).finally(() => { if (active) setSessionReady(true); });
    return () => { active = false; };
  }, []);
  const navigate = (next: View) => { window.location.hash = next === 'home' ? '' : next; setView(next); };
  useEffect(() => {
    const sync = () => { setView(getView()); };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); document.title = `${view === 'home' ? 'Invest with perspective' : view === 'support' ? 'Messages' : view.charAt(0).toUpperCase() + view.slice(1)} — Invemon`; }, [view]);
  const home = () => navigate('home');
  const signup = () => navigate('signup');
  const login = () => navigate('login');
  const dashboard = () => navigate('dashboard');
  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true); setSessionError('');
    try {
      if (SERVER_ACCOUNTS && !LOCAL_DASHBOARD_PREVIEW && account?.serverUserId) await accountAction('logout');
      try { localStorage.removeItem('invemon-account'); } catch { /* The server session is already revoked. */ }
      setAccount(null); home();
    } catch (err) { setSessionError(err instanceof Error ? err.message : 'Sign out failed.'); }
    finally { setSigningOut(false); }
  };
  useEffect(() => {
    if(sessionReady && account?.adminRole && (view==='login'||view==='admin-login'||(account.adminRole==='super_admin'&&view==='dashboard'))) navigate('admin');
  }, [sessionReady, account?.adminRole, view]);
  // One boundary per route keeps a crash inside one workspace from blanking
  // the whole application, and re-mounts cleanly when the visitor navigates.
  const route = (label:string,node:React.ReactNode)=><ErrorBoundary key={`${view}:${label}`} label={label}>{node}</ErrorBoundary>;
  return <SuperAdminContext.Provider value={account?.adminRole==='super_admin'}>
    <ThemeToggle />
    {LOCAL_DASHBOARD_PREVIEW&&<aside role="status" style={{position:'sticky',top:0,zIndex:10000,padding:'8px 16px',textAlign:'center',background:'#f3e8c8',color:'#382f1e',fontSize:13}}>Synthetic local preview · Sample balances and activity only — not real account data. Read-only; nothing is saved. <button type="button" onClick={()=>{setAccount(LOCAL_PREVIEW_ACCOUNT);navigate('dashboard');}} style={{marginLeft:12,textDecoration:'underline'}}>Open dashboard</button></aside>}
    {view==='policies'&&route('Policy acceptance',<PolicyAcceptance/>)}
    {(view==='terms'||view==='privacy'||view==='risk'||view==='funding-conditions')&&route('Legal document',<Suspense fallback={<RouteFallback label="Loading document"/>}><LegalPage documentId={view}/></Suspense>)}
    {view === 'admin' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'admin' && sessionReady && !account && <main className="login-main"><h1>Admin sign-in required</h1><a className="db-btn" href="#admin-login">Sign in to administration</a></main>}
    {view === 'admin' && sessionReady && account && route('Administration',<Suspense fallback={<RouteFallback label="Loading administration"/>}><AdminPage onSignOut={() => void signOut()} signingOut={signingOut} /></Suspense>)}
    {view === 'withdrawals' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'withdrawals' && sessionReady && route('Withdrawals',<Suspense fallback={<RouteFallback label="Loading withdrawals"/>}><WithdrawalsPage key={account?.serverUserId||'signed-out'} userId={account?.serverUserId} /></Suspense>)}
    {view === 'funding' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'funding' && sessionReady && route('Funding',<Suspense fallback={<RouteFallback label="Loading funding"/>}><FundingPage account={SERVER_ACCOUNTS ? account : null} onBack={dashboard} onLogin={login} /></Suspense>)}
    {view === 'support' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'support' && sessionReady && route('Support',<Suspense fallback={<RouteFallback label="Loading messages"/>}><SupportPage signedIn={SERVER_ACCOUNTS && Boolean(account?.serverUserId)} isAdmin={Boolean(account?.adminRole)} onBack={dashboard} onLogin={login} /></Suspense>)}
    {(view === 'reset' || view === 'verify') && route('Account link',<Suspense fallback={<RouteFallback label="Loading your link"/>}><AccountLinkPage key={view} purpose={view} onLogin={login} /></Suspense>)}
    {view === 'emails' && <main className="funding-page"><h1>Email previews are not part of the customer account</h1><button className="db-btn" onClick={home}>Back to home</button></main>}
    {view === 'home' && route('Home',<HomePage onSignup={signup} onLogin={login} onExplore={dashboard} onSupport={() => navigate('support')} />)}
    {SERVER_ACCOUNTS && (view === 'signup' || view === 'login' || view === 'admin-login') && route('Sign in',<Suspense fallback={<RouteFallback label="Loading secure sign in"/>}><ServerAuthPage key={view} register={view === 'signup'} onBack={home} onSwitch={view === 'signup' ? login : signup} onComplete={next => { setAccount(next); setSessionError(''); navigate(next.adminRole || view==='admin-login' ? 'admin' : 'dashboard'); }} /></Suspense>)}
    {sessionError && <div role="alert" className="account-service-notice">{sessionError} <button type="button" onClick={() => window.location.reload()}>Retry connection</button></div>}
    {view === 'dashboard' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'dashboard' && sessionReady && route('Dashboard',<Suspense fallback={<RouteFallback/>}><AccountDashboard account={account} onAccount={setAccount} onBack={home} onLogin={login} onSignOut={() => void signOut()} signingOut={signingOut} /></Suspense>)}

    {account?.serverUserId&&['dashboard','admin','support'].includes(view)&&<MessageNotifications key={account.serverUserId} userId={account.serverUserId}/>}
    <PrivacyChoices />
  </SuperAdminContext.Provider>;
}
