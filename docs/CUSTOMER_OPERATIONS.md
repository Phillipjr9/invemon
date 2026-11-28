# Customer operations workspace

Open Administration → Customers, search an email/account ID, then select a customer.

## Available
- Exact asset/network balances, including reserved and unreserved amounts.
- Latest 100 production funding requests for that customer, with NOWPayments invoice/payment IDs, provider status, reconciliation status and linked credit journal. No secrets, raw callback payloads or checkout links are exposed.
- Latest 100 completed internal trades and withdrawal reservations.
- Latest 100 immutable manual adjustments, with actor, reason, evidence reference, before/after units and journal ID.
- Staff workspace reads create a security event identifying the viewed customer. This is a read-only staff customer view, not a customer login or full impersonation. No customer cookie/token is issued; existing Admin/Super Admin, verified-email and MFA checks remain enforced.

## Real corrections
Only Super Admin may submit an adjustment. Requires current password, positive exact decimal amount, explicit direction, registered asset/network, unique reviewed evidence reference, a 10–2,000 character reason, acknowledgement and a stable UUID request key. This is a correction, not a substitute for the provider settlement flow. A credit changes real spendable customer liability: operators must independently verify backing and authorization. This version does not provide dual-person approval.

The database posts balanced customer-liability/adjustment-clearing entries and the audit row atomically. It does not modify old entries, custody accounts, funding requests, provider status or credited-deposit mappings. Clearing is an accounting offset, not evidence of funded custody. Concurrent operations share the existing customer-funds lock; expected-total checks reject stale submissions, and insufficient unreserved balances cannot be debited. A duplicate request ID with identical actor/payload returns the original journal. Changed payloads and duplicate evidence references are rejected.

After an attempted request, UI details remain locked and retries reuse the UUID and expected total. Passwords clear after every attempt. On uncertain responses, refresh adjustment history and reconcile the displayed request reference before opening another request. Browser reload/closing can discard the in-memory request draft; heed the unsaved-change warning. Do not resubmit as a new correction without reconciliation.

## Release gate
1. Apply the repository migration runner (`npm run db:migrate`) with server database configuration privately supplied. It atomically applies/reapplies the complete numbered schema, now including `021_customer_operations.sql`.
2. Review evidence, correction permissions, clearing-account reconciliation, amount limits, recovery and monitoring procedures. No hosted migration or concurrency check is implied by local tests.
3. Only then set server-only `ADMIN_BALANCE_ADJUSTMENTS_ENABLED=true` in the intended deployment and redeploy. The API defaults to disabled. Never use a `VITE_` variable.

No simulator, provider-confirmation overwrite, deposit retry/reconciliation mutation, payout dispatch, role management or full impersonation is included in this increment. Existing verified provider settlement remains responsible for production deposit credits.

## Validation
API/PGlite tests cover role/MFA checks, disabled gate, password and precision validation, customer isolation, real payment reads, exact balanced credits/debits, immutable audits, retries, duplicate evidence, stale balances, reservation protection and new customer asset accounts. The real migration runner is reapplied twice in tests. Browser coverage uses mocked HTTP to exercise provider-status distinctions, Super Admin-only controls, stable conflict retries, password clearing and light/dark 320–1440px layouts.

## Hosted activation record

At the owner's request, Vercel production deployment `dpl_5okpsLaEn8hanLYvCDimDDcNDcDV` ran the complete atomic migration set successfully, with build output explicitly confirming `021_customer_operations.sql`. No database credentials were retrieved or printed.

The temporary production `RUN_DB_MIGRATIONS` flag was then returned to `false`. Production `ADMIN_BALANCE_ADJUSTMENTS_ENABLED` was set to `true`. Final deployment `dpl_BkRNSSNfE4WwzMup7tJ3xdr6HC9A`, source `ac1ffae4ede7b583f53a1147eb6b03e2216e0a71`, reached READY/PROMOTED with `www.invemon.org` assigned. PR #13 remained open; deployment was explicitly from the current branch's source, not a merge.

No customer balance correction or provider payment modification was performed for verification. An authenticated Super Admin end-to-end check remains outstanding. Environment activation is not evidence of provider custody, settlement correctness or completed operational review.

`vercel.json` now calls `scripts/vercel-build.mjs`: normal builds only compile; explicitly setting `RUN_DB_MIGRATIONS=true` runs the migration runner first and aborts the build on migration failure. The script rejects migration requests outside `VERCEL_ENV=production`. Keep the flag false for ordinary deployments. The guard's preview rejection, the normal local build, and migration runner reapplication test were verified locally.
