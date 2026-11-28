# System verification — pass 1: foundations

## Scope and revision

Reviewed merged baseline `eda3661fa9ffbea8d61970312c35bc69ff0b2795` on `arena/79557495-invemon`. This is the first staged review, not an entire-system sign-off. No hosted database access, production settings changes, real emails, financial events, live provider calls or account changes were performed. Reproductions used an isolated PGlite database and mocked HTTP.

Earlier `SYSTEM_READINESS_REVIEW.md` describes older releases and contains superseded items (for example, staff management now exists). Use current source and this staged review rather than treating old pending lists as current evidence.

## Baseline results

- Installed locked dependencies with `npm ci` (initial test launch could not run because this fresh workspace had no dependencies).
- `npm test`: **179 passing tests**, 21 test commands.
- `npm exec --no -- tsc --noEmit`: passed.
- `npm run build`: passed.
- `npm audit --omit=dev --json`: zero known production dependency advisories. This does not establish absence of application vulnerabilities.
- Standard browser runner: eight suites passed, then staff-management suite failed at its restricted-navigation assertion.
- Remaining seven browser suites executed independently and passed.
- Staff diagnostic rerun, waiting for the actual restricted permissions response, passed. Do not report the unchanged standard browser runner as fully green.
- Browser tests use mocked HTTP and Chromium; they do not establish hosted authorization, provider settlement or inbox delivery.

## Confirmed findings

### F-01 — High: readiness can be green with financial/staff schema missing

Evidence: `server/operations.mjs` requires only ten early account/support tables. `server/routes/health.mjs` checks those plus selected support/MFA columns, not ledger, reservation, trading, withdrawal, staff, legal or financial-email triggers/functions.

Local reproduction: apply migrations 001–005 and 019 only; configure an operator secret and valid application origin; call the authenticated health handler. Observed HTTP 200 and `ready: true`, while `to_regclass('public.ledger_journals')` and `to_regclass('public.staff_access')` both return null.

Impact: the advertised database/schema readiness result can conceal broken current workspaces. This does **not** demonstrate that production is missing those tables; hosted migrations through 023 were recorded earlier.

Required fix: define current feature-aware schema contracts including critical columns, functions and triggers; return false with safe missing-object diagnostics. Add negative tests removing each important subsystem object. A missing optional disabled integration should not be confused with missing mandatory schema.

### F-02 — High: token-based password reset omits security notification and audit event

Evidence: `server/routes/account.mjs` ordinary password changes enqueue `password_changed`; `server/account-links.mjs` `consumeAccountLink('reset', ...)` atomically changes the password, consumes the token and revokes sessions but creates neither that email nor a security event for the reset.

Local reproduction: create a local account and an unexpired hashed reset token; consume the token successfully; query the outbox for `password_changed` for that account. Observed zero records.

Impact: someone whose password was reset does not receive the normal password-change warning. Existing single-use token, expiry, session revocation and retained-MFA protections passed baseline tests.

Required fix: atomically enqueue a deduplicated password-change notice and safe security audit event with successful reset consumption, then make a bounded post-commit delivery attempt. Failed/replayed/expired tokens must never emit a notice. Public reset-request responses must remain generic.

### F-03 — High: invited/legacy account consent lifecycle is incomplete

Evidence: `server/admin-staff.mjs` intentionally does not fabricate acceptance; `db/019_legal_acceptance.sql` permits acceptance only with `source='signup'` and a single acceptance row per user. `server/legal.mjs` acceptance validation is used by registration, not a post-invitation/reacceptance endpoint. Current financial routes do not gate operations on recorded current-policy acceptance.

Impact: manually invited customers can finish password/verification/MFA setup without a supported way to acknowledge the policies. Historical acceptance is not a substitute for a future consent lifecycle.

Required fix: design explicit authenticated acceptance for invited and existing users; retain immutable version history and display required documents before acceptance. Decide and document which operations require current consent. Do not insert administrative or inferred consent. This is a product/legal workflow gap, not a compliance determination.

### F-04 — Medium: broad initial staff navigation and a timing-sensitive browser assertion

Evidence: `src/pages/AdminPage.tsx` initializes permissions to all five Admin permissions and renders sidebar buttons before access loads. Its response fallback also treats missing permissions as broad access. `scripts/verify-admin-staff.mjs:35–36` waits for Customers (already present initially), then immediately counts restricted buttons.

Observed: unchanged runner failed with `1 !== 0`; diagnostic waiting for the restricted-overview note passed. Backend permission-denial and revocation tests pass. No unauthorized data access was demonstrated.

Required fix: initialize no permissions, keep restricted navigation unavailable until authorization loads, validate API permissions and use a safe fallback for missing permissions. Browser tests should deliberately hold the authorization response, assert the loading/denied state, then await the authenticated restricted state. Do not merely add a sleep.

### F-05 — Medium: distributed password-attempt protection needs review

Evidence: login password attempts use the shared IP-scoped `auth` rate limiter in `server/routes/account.mjs`/`server/core.mjs`; only second-factor attempts add a user-scoped quota in `server/mfa.mjs`.

Impact: the application code has no equivalent account-scoped password-attempt quota. A distributed attacker is not limited by one IP bucket. Hosting-layer protections were not inspected, so this is not a claim that no infrastructure controls exist.

Required review: bounded account-scoped password throttling with enumeration-resistant responses, bot protections and careful lockout/availability behavior. MFA continues to protect enrolled accounts; this does not replace password-attempt controls.

## Foundation controls with passing automated evidence

- Password hashing with random salts and expensive derivation; unknown-user derivation avoids an obvious shortcut.
- Hashed opaque session tokens, production Secure/HttpOnly/SameSite cookies and expiry.
- Mutation origin/content-type checks and server-scoped ownership.
- Single-use expiring reset/verification tokens; reset does not bypass MFA.
- Encrypted MFA secrets, atomic TOTP/recovery-code replay rejection and session revocation.
- Super Admin-only staff writes, self/bootstrap protection, explicit limited permissions, stable retries, stale revisions and immutable management history.
- Support internal-note isolation and explicit support-role/MFA gates.

These are tested controls, not a penetration-test certification. Password-reset/login concurrency under real hosted PostgreSQL remains outside PGlite evidence.

## Staged review queue

1. **Foundations — completed inspection, unresolved findings above.**
2. Deposits/payment verification — deep review pending: callback ordering, replay and payment binding, provider evidence, reconciliation/monitor accuracy and failure recovery.
3. Ledger/trading — deep review pending: precision, concurrent balances/holds, inventory backing boundaries, quote expiry and idempotency.
4. Withdrawals — deep review pending: destination security, reserve/cancel/review transitions, payout evidence, recovery and completion notifications.
5. Notifications/support — deep review pending: retry scheduling/capacity, expiry, delivery outcomes, stale status notices and escalation.
6. Customer/admin UI — deep review pending: honest status, error/retry states, accessibility and pagination, beyond current mocked browser coverage.
7. Operations/release/recovery — pending: hosted readiness, CI execution, alerts, isolated restore test, key recovery and real operator/provider checks.

No finding was silently repaired or deployed during this audit pass. No prior successful deployment is being presented as proof of real settlement, reserves, custody, inbox delivery or disaster recovery.

## Remediation update

F-01–F-05 have now been addressed in this branch with regression tests. See FOUNDATION_FIXES.md for exact behavior, validation and rollout requirements. The original observations above are retained as audit evidence rather than rewritten as if they never occurred. Migration 024 and deployment remain outstanding; production is not claimed fixed by local results.
