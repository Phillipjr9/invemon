import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import Icon from './Icon';
import './admin-signup-notifications.css';

type Address = { line1?: string; line2?: string; city?: string; region?: string; postalCode?: string; country?: string };
type Profile = { name?: string; country?: string; goal?: string; risk?: string; monthlyAmount?: string; plan?: string; address?: Address };
type Signup = {
  id: string; user_id: string; email: string; created_at: string; registered_at: string;
  email_verified: boolean; signup_email_verified: boolean; mfa_enabled: boolean; access_status: string;
  profile: Profile | null; google_linked: boolean; created_by_staff: boolean;
  policy_version: string | null; policy_accepted_at: string | null; policy_source: string | null;
  assigned_admin_email: string | null; read: boolean;
};
type Result = { notifications: Signup[]; nextCursor: string | null; unreadCount: number; notice: string };

const text = (value: unknown) => String(value ?? '').trim();
const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString() : '';
const addressLine = (address?: Address) => address ? [address.line1, address.line2, address.city, address.region, address.postalCode, address.country].map(text).filter(Boolean).join(', ') : '';
const money = (value?: string) => {
  if (value === undefined || value === '') return '';
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }) : text(value);
};
const method = (signup: Signup) => signup.created_by_staff ? 'Created by staff' : signup.google_linked ? 'Google sign-up' : 'Email and password';

export default function AdminSignupNotifications({ active, onUnreadChange }: { active: boolean; onUnreadChange?: (count: number) => void }) {
  const [notifications, setNotifications] = useState<Signup[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);

  const apply = useCallback((result: Result, append = false) => {
    setNotifications(old => append ? [...(old || []), ...result.notifications.filter(entry => !old?.some(item => item.id === entry.id))] : result.notifications);
    setNextCursor(result.nextCursor);
    setUnread(result.unreadCount);
    onUnreadChange?.(result.unreadCount);
    setNotice(result.notice);
  }, [onUnreadChange]);

  const load = useCallback(async () => {
    setBusy(true); setError(''); setStatus('');
    try { apply(await api<Result>('admin?view=signups')); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Sign-up notifications unavailable.'); }
    finally { setBusy(false); }
  }, [apply]);

  // Load once for the top-bar unread count, then refresh whenever the workspace opens.
  const loaded = useRef(false);
  useEffect(() => { if (!loaded.current || active) { loaded.current = true; void load(); } }, [active, load]);

  const older = async () => {
    if (!nextCursor) return;
    setLoadingMore(true); setError('');
    try { apply(await api<Result>(`admin?view=signups&before=${encodeURIComponent(nextCursor)}`), true); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Older sign-ups unavailable.'); }
    finally { setLoadingMore(false); }
  };

  const markRead = async (id?: string) => {
    setBusy(true); setError(''); setStatus('');
    try {
      const result = await api<{ unreadCount: number }>('admin', 'POST', { action: 'signup-notifications', operation: id ? 'read' : 'read-all', ...(id ? { id } : {}) });
      setNotifications(old => old?.map(entry => id && entry.id !== id ? entry : { ...entry, read: true }) || null);
      setUnread(result.unreadCount);
      onUnreadChange?.(result.unreadCount);
      setStatus(id ? 'Notification marked as read.' : 'All sign-up notifications marked as read.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update the notification.'); }
    finally { setBusy(false); }
  };

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return notifications;
    return notifications?.filter(entry => {
      const profile = entry.profile || {};
      return `${profile.name || ''} ${entry.email} ${profile.country || ''} ${entry.user_id} ${profile.goal || ''}`.toLowerCase().includes(needle);
    }) || null;
  }, [notifications, query]);

  return <section className="funding-card admin-signups" aria-label="New customer sign-up notifications" hidden={!active}>
    <div className="funding-row admin-signups-head">
      <div>
        <span className="funding-eyebrow">ADMINISTRATOR INBOX</span>
        <h2>New customer sign-ups</h2>
        <p>One record is created for every new account, including the profile details submitted at sign-up. {unread ? `${unread} unread` : 'All caught up'}. Read state is personal to your Administrator account.</p>
      </div>
      <div className="admin-signups-actions">
        <button className="db-btn" type="button" disabled={busy} onClick={() => void load()}>{busy ? 'Refreshing…' : <><Icon name="clock" size={15}/> Refresh inbox</>}</button>
        <button className="db-btn" type="button" disabled={busy || !unread} onClick={() => void markRead()}>Mark all read</button>
      </div>
    </div>

    <label className="admin-signups-search">Search loaded sign-ups
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name, email, country, goal or account ID" maxLength={100} />
    </label>
    <p className="admin-signups-scope" role="note">Scope: Super Admin sees every sign-up; a limited Administrator sees assigned customers only. {notice}</p>
    {error && <p className="admin-signups-alert" role="alert">{error}</p>}
    {status && <p className="flow-success" role="status">{status}</p>}
    {notifications === null && !error && <p role="status">Loading sign-up notifications…</p>}
    {notifications !== null && !visible?.length && <div className="admin-signups-empty"><Icon name="bell" size={26}/><strong>{query ? 'No loaded sign-up matches this search.' : 'No sign-up notifications recorded yet.'}</strong><p>{query ? 'Clear the search to see loaded records. Older pages are not searched.' : 'New accounts will appear here automatically, with the details submitted at sign-up.'}</p></div>}

    {visible && visible.length > 0 && <ol className="admin-signups-list">
      {visible.map(signup => {
        const profile = signup.profile || {};
        const address = addressLine(profile.address);
        return <li key={signup.id} className={signup.read ? 'is-read' : 'is-unread'}>
          <article aria-label={`Sign-up from ${profile.name || signup.email}`}>
            <header>
              <div className="admin-signups-who">
                <span className="admin-signups-mark" aria-hidden="true">{text(profile.name || signup.email).slice(0, 2).toUpperCase()}</span>
                <div>
                  <h3>{text(profile.name) || 'Name not provided'} {!signup.read && <span className="admin-signups-dot" role="img" aria-label="Unread" />}</h3>
                  <p>{signup.email}</p>
                  <small>Signed up {when(signup.registered_at || signup.created_at)}</small>
                </div>
              </div>
              <div className="admin-signups-tags">
                <span className={`admin-signups-tag ${signup.email_verified ? 'is-ok' : ''}`}>{signup.email_verified ? 'Email verified' : 'Email unverified'}</span>
                <span className="admin-signups-tag">{method(signup)}</span>
                <span className="admin-signups-tag">{signup.access_status}</span>
                {signup.mfa_enabled && <span className="admin-signups-tag is-ok">MFA enabled</span>}
              </div>
            </header>

            <dl className="admin-signups-detail">
              <div><dt>Full name</dt><dd>{text(profile.name) || 'Not provided'}</dd></div>
              <div><dt>Email address</dt><dd>{signup.email}</dd></div>
              <div><dt>Country of residence</dt><dd>{text(profile.country) || 'Not provided'}</dd></div>
              <div><dt>Residential address</dt><dd>{address || 'Not provided'}</dd></div>
              <div><dt>Investment goal</dt><dd>{text(profile.goal) || 'Not provided'}</dd></div>
              <div><dt>Risk profile</dt><dd>{text(profile.risk) || 'Not provided'}</dd></div>
              <div><dt>Planned monthly amount</dt><dd>{money(profile.monthlyAmount) || 'Not provided'}</dd></div>
              <div><dt>Selected plan</dt><dd>{text(profile.plan) || 'Not provided'}</dd></div>
              <div><dt>Account ID</dt><dd><code>{signup.user_id}</code></dd></div>
              <div><dt>Sign-up method</dt><dd>{method(signup)}</dd></div>
              <div><dt>Email verified at sign-up</dt><dd>{signup.signup_email_verified ? 'Yes' : 'No'}</dd></div>
              <div><dt>Policy acceptance</dt><dd>{signup.policy_version ? `${signup.policy_version} · ${when(signup.policy_accepted_at)}${signup.policy_source ? ` · ${signup.policy_source}` : ''}` : 'Not recorded'}</dd></div>
              <div><dt>Assigned Administrator</dt><dd>{signup.assigned_admin_email || 'Unassigned'}</dd></div>
            </dl>

            <footer>
              <small>Notification {signup.id} · Password hashes, MFA secrets and session tokens are never included.</small>
              {!signup.read && <button className="db-btn" type="button" disabled={busy} onClick={() => void markRead(signup.id)}>Mark read</button>}
            </footer>
          </article>
        </li>;
      })}
    </ol>}

    {nextCursor && <button className="db-btn admin-signups-more" type="button" disabled={loadingMore} onClick={() => void older()}>{loadingMore ? 'Loading…' : 'Load older sign-ups'}</button>}
  </section>;
}
