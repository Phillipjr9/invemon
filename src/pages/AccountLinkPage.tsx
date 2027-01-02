import Icon from '../components/Icon';
import './account-link.css';
import PasswordInput from '../components/PasswordInput';
import { useEffect, useState, type FormEvent } from 'react';
import { accountAction } from '../services/api';

export default function AccountLinkPage({ purpose, onLogin }: { purpose: 'reset' | 'verify'; onLogin: () => void }) {
 const [token] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('token') || '');
 const [password, setPassword] = useState(''), [confirm, setConfirm] = useState('');
 const [busy, setBusy] = useState(false), [done, setDone] = useState(false), [error, setError] = useState('');
 // Fragments are not sent to the server. Remove the secret from browser history
 // before rendering any third-party chart or asset UI; consumption requires POST.
 useEffect(() => { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${purpose}`); window.dispatchEvent(new Event('invemon:auth-link-sanitized')); }, [purpose]);
 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault(); if (busy) return;
  const data = Object.fromEntries(new FormData(event.currentTarget));
  if (purpose === 'reset' && data.password !== data.confirm) { setError('Passwords do not match.'); return; }
  setBusy(true); setError('');
  try { await accountAction(purpose === 'reset' ? 'reset-password' : 'verify-email', {token,password:data.password}); setDone(true); }
  catch (err) { setError(err instanceof Error ? err.message : 'Unable to complete this request.'); }
  finally { setPassword(''); setConfirm(''); setBusy(false); }
 }
 return <main className="account-link-page"><section className="account-link-card"><div className="account-link-brand">invemon.</div><span className="account-link-icon"><Icon name={done?'check':purpose==='reset'?'lock':'mail'} size={25}/></span><span className="account-link-eyebrow">Account security</span><h1>{purpose === 'reset' ? 'Set a new password' : 'Verify your email'}</h1><p>{purpose==='reset'?'Choose a unique password to get back to your account securely.':'Confirm your sign-in email to keep your account details up to date.'}</p>
  {done ? <p role="status" className="account-link-success">{purpose === 'reset' ? 'Password updated. All existing sessions were signed out.' : 'Your email address is verified. Sign in or refresh account settings to see the updated status.'}</p> : !token ? <p role="alert">This link is missing its token. Request a new link from sign-in or account settings.</p> : <form className="login-form" onSubmit={submit}>
   <p className="account-link-note">Links expire after 30 minutes and can be used only once. Only continue if you requested this email.</p><fieldset disabled={busy} style={{border:0,padding:0,margin:0,display:'grid',gap:20,minWidth:0}}>
   {purpose === 'reset' && <><label className="login-field">New password<PasswordInput name="password" value={password} onChange={e=>setPassword(e.target.value)} aria-describedby="reset-guidance" autoComplete="new-password" minLength={8} maxLength={128} required /></label><label className="login-field">Confirm new password<PasswordInput name="confirm" value={confirm} onChange={e=>setConfirm(e.target.value)} aria-describedby="reset-match" aria-invalid={confirm&&password!==confirm?true:undefined} autoComplete="new-password" minLength={8} maxLength={128} required /></label><p id="reset-guidance" style={{margin:0}}>Use 8–128 characters. A unique passphrase is a good choice.</p><p id="reset-match" aria-live="polite" style={{margin:0}}>{confirm?(password===confirm?'Your new passwords match.':'Your new passwords do not match yet.'):'Enter the same password in both fields.'}</p><p className="account-link-note">Updating your password signs out all existing sessions. Password reset signs out existing sessions; sign in again with your password and the email code sent to your verified address.</p></>}
   <button type="submit" className="account-link-submit" disabled={busy}>{busy ? 'Please wait…' : purpose === 'reset' ? 'Update password' : 'Verify email address'}</button></fieldset>
  </form>}
  {error && <p role="alert" className="login-alert is-error">{error}</p>}<button className="login-back" onClick={onLogin}>Back to sign in</button>
 </section></main>;
}
