import {useUnsavedChanges} from '../hooks/useUnsavedChanges';
import { useState, type FormEvent } from 'react';
import PasswordInput from './PasswordInput';
import Icon from './Icon';
import { accountAction } from '../services/api';

export default function ChangePasswordForm({ onChanged, onBusyChange, onDirtyChange, disabled = false }: { onChanged: () => void; onBusyChange: (busy: boolean) => void; disabled?: boolean; onDirtyChange?:(dirty:boolean)=>void }) {
 const [current, setCurrent] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('');
 const [busy, setBusy] = useState(false), [error, setError] = useState('');
 useUnsavedChanges(Boolean(current||password||confirm||busy),onDirtyChange);
 const validLength = password.length >= 12 && password.length <= 128;
 const matches = !!confirm && password === confirm;
 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (busy || disabled) return;
  setError('');
  if (!validLength) { setError('Use 12–128 characters for your new password.'); return; }
  if (!matches) { setError('New passwords do not match.'); return; }
  if (current === password) { setError('Choose a password different from your current password.'); return; }
  setBusy(true); onBusyChange(true);
  try { await accountAction('password', { currentPassword: current, password }); onChanged(); }
  catch (err) { setError(err instanceof Error ? err.message : 'Unable to update your password. Please try again.'); }
  finally { setCurrent(''); setPassword(''); setConfirm(''); setBusy(false); onBusyChange(false); }
 }
 return <section className="settings-block password-update" aria-labelledby="password-update-title">
  <header className="password-update-heading"><span className="password-update-icon"><Icon name="lock" size={22}/></span><div><h4 id="password-update-title">Change password</h4><p>Keep your account protected with a unique password.</p></div></header>
  <form className="settings-form" onSubmit={submit} aria-busy={busy}>
   <fieldset disabled={busy || disabled}><legend className="settings-sr-only">Update your password</legend>
    <label>Current password<PasswordInput name="currentPassword" autoComplete="current-password" required maxLength={128} value={current} onChange={e => setCurrent(e.target.value)}/></label>
    <div className="password-new-fields"><label>New password<PasswordInput name="password" autoComplete="new-password" required minLength={12} maxLength={128} aria-describedby="password-guidance" value={password} onChange={e => setPassword(e.target.value)}/></label>
    <label>Confirm new password<PasswordInput name="confirmPassword" autoComplete="new-password" required minLength={12} maxLength={128} aria-describedby="password-match" aria-invalid={confirm && !matches ? true : undefined} value={confirm} onChange={e => setConfirm(e.target.value)}/></label></div>
    <ul className="password-requirements" id="password-guidance"><li className={validLength ? 'met' : ''}><Icon name={validLength ? 'check' : 'lock'} size={15}/>12–128 characters</li><li>Use a unique passphrase you don’t use on another account.</li></ul>
    <p id="password-match" className={`password-match ${matches ? 'matched' : ''}`} aria-live="polite">{confirm ? matches ? 'Your new passwords match.' : 'Your new passwords do not match yet.' : 'Enter your new password again to confirm it.'}</p>
    <div className="password-session-notice"><Icon name="lock" size={19}/><p><strong>You’ll be signed out everywhere.</strong><span>After updating, sign in again with your new password on each device, including this one.</span></p></div>
    {error && <p role="alert" className="db-alert">{error}</p>}
    <div className="password-update-actions"><span>Never share your password with anyone.</span><button className="db-btn lime" type="submit">{busy ? 'Updating password…' : 'Change password & sign out'}</button></div>
   </fieldset>
  </form>
 </section>;
}
