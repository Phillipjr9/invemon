# Invemon system review — 30 November 2026

## Scope and limits

This is a prioritized repository and configuration review, not a full penetration test, financial audit, compliance certification or proof of production behavior. It covers the current working branch (`5027a60` at review time), selected Vercel project/deployment metadata, GitHub Actions status, and local tests. Production database contents, live provider behavior, a logged-in production account, actual inbox delivery, external schedulers, infrastructure security and backups were not inspected or modified. Some older design documents describe intermediate versions and have been superseded by later code and rollout records.

## Confirmed current state

- The latest Vercel production deployment inspected was READY and used main commit `fa30e67c50a265e860470eb2b15969e4a773a3da`, **not** the branch commit containing signup alerts. The release record `PRODUCTION_RELEASE_031.md` records migration 031 as applied; migration 032 was not independently checked on the live database and its code is not deployed in that production deployment.
- The current Vercel project settings list `INTERNAL_TRADING_ENABLED=true` and `ADMIN_BALANCE_ADJUSTMENTS_ENABLED=true` for production. These settings alone do not prove that current production deployment uses the same values, that inventories or policies are configured, or that any financial transaction has occurred. Review active deployment configuration and operational readiness; do not change money flags without an authorized risk assessment.
- Vercel project metadata reports no configured Vercel cron definitions. An external scheduler could exist; it was not verified. The project has an email sender, origin and sensitive Resend key setting, but setting presence does not establish valid credentials, domain verification or delivery. The environment-variable list was truncated, so absence of any other setting cannot be inferred.
- The latest GitHub Actions run for main failed before any step started. The GitHub check annotation says the account is locked due to a billing issue.
- Local `npm test`: 245 tests passed; TypeScript `npx tsc --noEmit` passed; `npm run build` passed; `npm audit --omit=dev --audit-level=high` reported zero known vulnerabilities. Test databases use PGlite and provider interactions are mocked.
- The browser runner could not start: Playwright's Chromium executable is not installed in this sandbox. No new browser pass is claimed. No real email, customer account, provider payment, balance change or payout was created in this review.

## Priority 0 — protect customers and money

### 1. Review enabled financial controls and financial-service readiness

`server/routes/inventory-trading.mjs` gates internal trading with `INTERNAL_TRADING_ENABLED`; `server/admin-customers.mjs` and related admin operations support real balance adjustments gated by `ADMIN_BALANCE_ADJUSTMENTS_ENABLED`. Both project settings are currently true. Internal trades are business-inventory ledger exchanges, not external broker execution or proof of custody or reserves (`docs/INTERNAL_CRYPTO_TRADING.md`). Manual balance corrections are not provider-confirmed deposits. Review whether the production deployment actually inherited these settings, who can use them, and whether reconciled inventory, maker/checker controls, liquidity, rate limits, evidence, operator training and legal approval are in place. Do not assert that a real trade or adjustment occurred based on flags.

### 2. Complete the withdrawal and returns-of-funds workflow before taking funds

The app records destinations, withdrawal requests and holds, and supports review. Approval is **not payment**. It does not implement external payout dispatch, a payout-staff destination reveal, verified completion, failed/returned payout recovery or end-to-end external reconciliation. See `docs/CUSTOMER_WITHDRAWALS.md` and current withdrawal/admin routes. Define and implement the payout/return process, safeguards, controls and evidence before relying on the system for customer money. Avoid enabling requests merely because the flag and key exist.

### 3. Independently verify deposits, backing and reconciliation

The code has production invoice and signed callback/settlement pathways, but mocked tests do not prove NOWPayments field compatibility, network/asset mapping, real-world finality or hosted concurrency. Missing provider network evidence deliberately fails closed (`docs/DEPOSIT_VERIFICATION.md`). Provider status and USD invoice face value do not prove fiat conversion, net proceeds, reserves or custody. Verify operator obligations, actual provider evidence and accounting treatment; rehearse duplicate/out-of-order callbacks and review/refund/reversal recovery on an isolated system before any restricted provider test. Bank instructions remain unpublished drafts, and automatic trusted bank-feed matching is not implemented (`server/funding.mjs`).

### 4. Legal, identity and operations decisions

The policies are operational drafts requiring counsel review, real operator identity/contact, applicable jurisdictions, eligibility, customer protections, retention and complaint procedures (`docs/LEGAL_POLICIES.md`). Signup self-attestation is not KYC/AML or independent age verification. Confirm regulatory, custody, licensing, sanctions and provider obligations before offering financial services. Policy reacceptance for existing/invited users is now implemented in the branch; older audit notes saying otherwise are superseded (`docs/FOUNDATION_FIXES.md`).

## Priority 1 — security, signup alerts and reliability

### 5. Signup alert authorization — locally remediated, not deployed

The following describes the original finding. The working branch now restricts recipients to IDs present in both the alert opt-in list and `SUPER_ADMIN_IDS`, rechecking that and account safeguards at delivery. Tests cover ordinary users, scoped staff, role revocation and opt-in removal. This fix has not been deployed. Scoped staff can still see assigned customers in the protected in-app inbox, but cannot receive global-profile email alerts.

Originally, the new alert queue checks whether allowlisted UUIDs belong to active, email-verified, MFA-enabled accounts, but **does not check their administrator role or customer scope**, and delivery only repeats those same checks plus allowlist membership (`server/admin-notifications.mjs:114–120`, `server/notifications.mjs:45–54`). A mistakenly allowlisted ordinary user, or a staff member later stripped of authorization but left on the allowlist, can receive new customer names, addresses and profile details. The in-app inbox has stronger `requireAdmin`/customer-scope checks. The local fix now restricts email delivery to opted-in Super Admins, with negative/revocation tests; deploy and verify it before enabling alerts. Consider sending a minimal notice with a link to the MFA-protected console rather than sensitive full profiles in email, subject to the user's product decision.

### 6. Make signup alert delivery durable and complete

The inbox trigger creates records for inserted accounts, but email alerts are queued **after** the signup transaction in the self-service email/password and Google handlers (`server/routes/account.mjs`, `server/google-auth.mjs`). A crash or database error after account commit may leave no email alert, with no automatic recovery; staff-created accounts get inbox records but do not enter these email queue paths. No immediate dispatch of the administrator's alert occurs there. The outbox worker processes at most three entries per invocation and expires pending/processing entries after 23 hours (`server/notifications.mjs`). Design transactional or recoverable alert enqueue, cover all intended account-creation paths, monitor backlog/failed/expired entries, and configure an authorized scheduler with sufficient capacity. Test signup during provider and database failures.

### 7. Deploy and configure signup notifications deliberately

The current branch feature is not in the inspected production deployment; apply migration 032 with the compatible application using a reviewed production rollout and backup, rather than assuming a READY deployment means the schema is current. The requested recipient's `app_users` UUID and active/verified/MFA status are not verified. `ADMIN_SIGNUP_ALERT_IDS` uses UUIDs, not email addresses. The bell refreshes when the console mounts or the workspace is opened, not continuously (`src/components/AdminSignupNotifications.tsx:53–55`). Backfilled old accounts reflect data at migration time rather than necessarily the original signup; the UI should make that distinction clear. Validate authorization fixes and privacy policy first; then test using an owned test account and mailbox.

### 8. Email delivery, abuse protection and monitoring

The protected health endpoint originally returned a hard-coded `liveMoney:false` even when separate financial flags could be enabled. The working branch now removes that misleading field and reports individual runtime flags in the protected endpoint; the public account endpoint also no longer returns it. These code changes are not yet deployed and do not certify financial readiness. The admin operations view separately reports relevant configuration flags.

Verify Resend domain/DNS, sender configuration and a real test inbox; a configured key or provider acceptance is not inbox delivery. There is no integrated signed delivery/bounce/complaint webhook (`docs/EMAIL_NOTIFICATIONS.md`). No Vercel cron definitions were seen; check for any external scheduler before creating another one. Configure authenticated retries, queue monitoring, failure alerts and appropriate retention. Set up and test error/uptime monitoring, WAF/bot protection, and incident response without logging sensitive fields (`docs/OPERATIONS.md`).

### 9. Backup, recovery and key custody

Confirm Neon backup/PITR coverage, database and key retention, then restore an isolated copy and exercise account access plus reconciliation. Securely back up MFA and, if used, withdrawal-encryption keys separately from the database; do not rotate them casually. Verify access revocation and recovery procedures. Repository documentation describes these as operational requirements; this review did not verify any provider backup or perform a restore (`docs/OPERATIONS.md`, `docs/CUSTOMER_WITHDRAWALS.md`).

### 10. Unblock CI and perform realistic testing

Fix GitHub account billing so Actions can run, then rerun the main/PR workflow. Install Chromium in a suitably network-enabled environment and run the full browser suite. Add a browser test for the new signup inbox, bell and permission/revocation states: the standard browser runner currently has no signup-alert-specific suite. Perform authorized isolated Neon multi-connection/concurrency tests, MFA recovery, actual provider sandbox/inbox checks, accessibility and independent security review. Local passing unit tests and a successful build are not a release certification.

## Priority 2 — product and operator gaps

- External broker execution is not implemented: `server/execution-adapters.mjs` has an empty allowlist. No real stock order execution, recurring investments, tax statements or authoritative performance reports are established by the UI. Reference/demo prices and valuations must remain explicitly labeled; assess market data rights and freshness.
- Several operator screens and customer histories show only the most recent 100 records (`server/routes/admin.mjs`, `server/admin-staff.mjs`, `server/routes/withdrawals.mjs`). Add scoped search/pagination, export and aging alerts before relying on these screens as complete operational queues or financial statements.
- Customer suspension, robust payout exception handling, inventory/custody reconciliation, payment lifecycle alerts and automated recovery remain operational or engineering work (`docs/STAFF_ACTIVATION_CHECKLIST.md`, `docs/DEPOSIT_VERIFICATION.md`).
- Some repository documentation is stale: `README.md` says MFA and Google login are not enabled, although code implements them subject to configuration; `docs/PRODUCTION_FUNDING_TRANSITION.md` and other older documents describe earlier disabled-only funding states. Consolidate a current feature/configuration matrix and clearly label historical release notes to prevent unsafe operational assumptions.

## Recommended order

1. Review the actually deployed financial flags, balances and customer obligations with the authorized operator; do not silently enable or disable services.
2. Close the signup email authorization and durable-queue gaps before configuring the recipient or deploying the feature.
3. Repair GitHub CI and run browser, accessibility and isolated Neon tests; verify backups and key recovery.
4. Plan and execute a controlled migration 032/application rollout, configure the verified admin recipient and monitored email worker, and verify with a test mailbox.
5. Complete legal, provider, custody, deposit reconciliation and payout/returns-of-funds work before representing the system as ready for real-money financial services.
