# User dashboard audit

Scope: source review of AccountDashboard, dashboard navigation, portfolio,
internal trading, market research, goals, activity/inbox, notices/correspondence,
profile/security/preferences, deposit and withdrawal pages; supporting API and
regression test review. This is a source/local-browser audit using mocked browser
APIs, not a production account review or provider-health certification.

## Verified issues fixed

1. **Exit routes bypassed draft warnings.** Website buttons, footer support/sign
   out links and nested in-dashboard hash links now pass through dashboard draft
   checks. Links opening a new tab do not unnecessarily discard the current
   draft. Existing dashboard section hash navigation is retained.
2. **Security drafts were invisible to Settings navigation.** Password fields,
   authenticator enrollment, entered codes/password, unacknowledged recovery
   codes and deletion confirmation now contribute to unsaved state, as do
   pending settings operations. Both Settings subnavigation and the dashboard
   shell use that state; browser reload/close is guarded. Password fields still
   clear after requests; recovery codes still require explicit acknowledgment.
3. **Internal trading had no leave warning.** Pair/amount drafts, live quotes and
   confirmation passwords now report dirty state and guard browser reload/close.
   Successful settlement clears the input draft. This does not extend quote
   validity, release holds or bypass server checks. Uncertain responses still
   require checking history and reusing the same quote.
4. **Withdrawal drafts could be silently lost.** Amount/destination-details
   drafts, passwords and uncertain locked requests now guard in-page exit links
   and browser reload/close. The warning tells the user to reconcile history
   before submitting again. Stable request keys and server authorization remain
   unchanged. Refreshing history does not create a new request key.
5. **Malformed balances could crash overview arithmetic.** Balance rows are
   validated before BigInt computation. Bad units/precision/reserved values
   produce Balance unavailable and a retry action, not a fabricated zero.
6. **Inbox requests could finish out of order.** A request generation and account
   identity check prevents older refresh/read completions from overwriting a
   newer account/request's inbox. Unread counts are validated as nonnegative
   safe integers. No read-state request is made without a signed-in identity.

## Remaining gaps, prioritized

### High: data/workflow completeness

- **Historical performance, contribution/growth and income series are not
  connected.** The overview discloses this; no historical returns are fabricated.
  Cost basis, investment returns and tax reporting are also unavailable.
- **Deposit history recovery is limited.** The API retains invoice URLs, but
  history presents references/statuses rather than a verified resume-checkout
  flow. Production history is bounded to 30 records; older-record pagination
  and a clear route for reconciling an interrupted checkout remain future work.
  Any resume control must revalidate provider URL, ownership, expiry and status.
- **Withdrawal and internal-trade archives are bounded** (latest 100), not full
  paginated statements. Do not describe loaded results as complete history.
- **Browser Back across top-level routes** is not comprehensively blocked by the
  component-level draft guards. Dashboard section Back is guarded, and visible
  exit links plus browser reload/close are covered. A unified router blocker is
  still needed for every top-level Back/Forward/programmatic transition.

### Medium: missing product capabilities and consistency

- **Auto-invest, passive-income tracking and portfolio insights** remain
  unavailable; corresponding screens disclose that status. Enabling them needs
  durable schedules/positions/reporting, not enabled buttons alone.
- **Overview summaries lag the Portfolio workspace.** Top holdings/allocation
  summaries are explicitly unavailable even though Portfolio has supported
  valuation/allocation snapshots. Reuse that validated API with consistent
  freshness, partial-valuation and privacy handling in a future improvement.
- **No per-session revocation UI.** Settings lists bounded sign-in session
  metadata and supports signing out all sessions, not selectively retiring a
  single device/session. Device/location names are not collected or guessed.
- **Some refreshes replace views rather than retaining a stale snapshot.**
  Recovery is exposed, but a consistent stale-data/freshness policy would improve
  resilience without representing old data as current.
- **Accessibility follow-up:** placeholder historical-analytics tabs are not a
  complete arrow-key tab widget. Broad automated responsive checks do not
  replace a full screen-reader/manual accessibility audit.

## Preserved financial and privacy boundaries

- Ledger units stay exact; USD/networks and reserved/unreserved funds remain
  distinct. Missing valuation is not zero. Display privacy still hides amounts
  and disables financial exports where already supported.
- Account authorization, ownership, verified-email/MFA/policy requirements,
  withdrawal limits and quote acceptance remain server-enforced.
- Payment request/redirect is not deposit credit; withdrawal approval is not
  payment. Internal inventory trading does not imply a blockchain transfer.
- Bank deposits remain unavailable; no checking/savings customer products,
  invented positions, guaranteed yields or fabricated activity were added.
- Customer messages remain scoped and rendered as plain text. Sensitive bank
  details, passwords, recovery codes and notification security links are not
  intentionally added to logs or exports by these changes.

## Validation and release

Full automated test command, TypeScript and production build pass. All 24 browser
suites passed after the functional changes, including 320–1440px light/dark checks
where covered. Added regressions check cancelled footer exits, password-settings
navigation, retaining an internal quote when cancelling navigation and malformed
balance recovery; balance validation also has a unit regression.

No database migration is introduced in this pass. No production deployment was
performed. Earlier pending migration 031 still accompanies the Admin email-opt-in
changes already on this branch.
