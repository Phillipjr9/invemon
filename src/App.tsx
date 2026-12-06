import {SuperAdminContext} from './components/AdminPasswordGate';
import PrivacyChoices from './components/PrivacyChoices';
import MessageNotifications from './components/MessageNotifications';
import PolicyAcceptance from './components/PolicyAcceptance';
import LegalPage from './pages/LegalPage';
import WithdrawalsPage from './pages/WithdrawalsPage';
import AdminPage from './pages/AdminPage';
import FundingPage from './pages/FundingPage';
import SupportPage from './pages/SupportPage';
import AccountLinkPage from './pages/AccountLinkPage';
import { useEffect, useState } from 'react';
import ThemeToggle from './components/ThemeToggle';
import { type InvestmentAccount } from './components/Dialogs';
import AccountDashboard from './pages/AccountDashboard';
import HomePage from './pages/HomePage';
import ServerAuthPage from './pages/ServerAuthPage';
import { SERVER_ACCOUNTS, api, accountAction } from './services/api';
import { Analytics } from '@vercel/analytics/react';

type View = 'policies' | 'home' | 'admin-login' | 'signup' | 'login' | 'dashboard' | 'emails' | 'reset' | 'verify' | 'support' | 'funding' | 'admin' | 'withdrawals' | 'terms' | 'privacy' | 'risk' | 'funding-conditions';
const getView = (): View => {
  const path = window.location.hash.slice(1).split('?')[0];
  if(path === 'deposit') return 'funding';
  return ['policies', 'admin-login', 'signup', 'login', 'dashboard', 'emails', 'reset', 'verify', 'support', 'funding', 'admin', 'withdrawals', 'terms', 'privacy', 'risk', 'funding-conditions'].includes(path) ? path as View : 'home';
};
export default function App() {
  const [view, setView] = useState<View>(getView);
  const [sessionReady, setSessionReady] = useState(!SERVER_ACCOUNTS);
  const [sessionError, setSessionError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [account, setAccount] = useState<InvestmentAccount | null>(() => {
    if (SERVER_ACCOUNTS) return null;
    try { return JSON.parse(localStorage.getItem('invemon-account') || 'null'); } catch { return null; }
  });
  useEffect(() => {
    if (!SERVER_ACCOUNTS) return;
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
      if (SERVER_ACCOUNTS && account?.serverUserId) await accountAction('logout');
      try { localStorage.removeItem('invemon-account'); } catch { /* The server session is already revoked. */ }
      setAccount(null); home();
    } catch (err) { setSessionError(err instanceof Error ? err.message : 'Sign out failed.'); }
    finally { setSigningOut(false); }
  };
  useEffect(() => {
    if(sessionReady && account?.adminRole && (view==='login'||view==='admin-login'||(account.adminRole==='super_admin'&&view==='dashboard'))) navigate('admin');
  }, [sessionReady, account?.adminRole, view]);
  return <SuperAdminContext.Provider value={account?.adminRole==='super_admin'}>
    <ThemeToggle />
    {view==='policies'&&<PolicyAcceptance/>}
    {(view==='terms'||view==='privacy'||view==='risk'||view==='funding-conditions')&&<LegalPage documentId={view}/>}
    {view === 'admin' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'admin' && sessionReady && !account && <main className="login-main"><h1>Admin sign-in required</h1><a className="db-btn" href="#admin-login">Sign in to administration</a></main>}
    {view === 'admin' && sessionReady && account && <AdminPage onSignOut={() => void signOut()} signingOut={signingOut} />}
    {view === 'withdrawals' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'withdrawals' && sessionReady && <WithdrawalsPage key={account?.serverUserId||'signed-out'} userId={account?.serverUserId} />}
    {view === 'funding' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'funding' && sessionReady && <FundingPage account={SERVER_ACCOUNTS ? account : null} onBack={dashboard} onLogin={login} />}
    {view === 'support' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'support' && sessionReady && <SupportPage signedIn={SERVER_ACCOUNTS && Boolean(account?.serverUserId)} isAdmin={Boolean(account?.adminRole)} onBack={dashboard} onLogin={login} />}
    {(view === 'reset' || view === 'verify') && <AccountLinkPage key={view} purpose={view} onLogin={login} />}
    {view === 'emails' && <main className="funding-page"><h1>Email previews are not part of the customer account</h1><button className="db-btn" onClick={home}>Back to home</button></main>}
    {view === 'home' && <HomePage onSignup={signup} onLogin={login} onExplore={dashboard} onSupport={() => navigate('support')} />}
    {SERVER_ACCOUNTS && (view === 'signup' || view === 'login' || view === 'admin-login') && <ServerAuthPage key={view} register={view === 'signup'} onBack={home} onSwitch={view === 'signup' ? login : signup} onComplete={next => { setAccount(next); setSessionError(''); navigate(next.adminRole || view==='admin-login' ? 'admin' : 'dashboard'); }} />}
    {sessionError && <div role="alert" className="account-service-notice">{sessionError} <button type="button" onClick={() => window.location.reload()}>Retry connection</button></div>}
    {view === 'dashboard' && !sessionReady && <main className="login-main" role="status">Checking your account session…</main>}
    {view === 'dashboard' && sessionReady && <AccountDashboard account={account} onAccount={setAccount} onBack={home} onLogin={login} onSignOut={() => void signOut()} signingOut={signingOut} />}

    {account?.serverUserId&&['dashboard','admin','support'].includes(view)&&<MessageNotifications key={account.serverUserId} userId={account.serverUserId} onOpen={()=>{
      if(view==='support')return true;
      if(!window.dispatchEvent(new Event('invemon:open-messages',{cancelable:true})))return false;
      navigate('support');return true;
    }}/>}
    <PrivacyChoices />
    <Analytics />
  </SuperAdminContext.Provider>;
}
