# Customer withdrawal requests and destinations

> Historical foundation note: migrations 035–036 add a separately gated manual external-payout and return recording flow. See `MANUAL_WITHDRAWAL_PAYOUTS.md` for current behavior and unresolved production risks. Only Super Admin can record withdrawal review decisions; authorized limited staff can view assigned requests. It still does not send or verify external payments.

Route `#withdrawals`, linked from the dashboard footer, ledger activity and Deposit page. API `/api/withdrawals`. Migration **010_customer_withdrawals.sql** required, together with migrations 008 and 009. This work has not migrated hosted Neon, changed deployment settings, enabled submissions or sent a payment.

## What is implemented

- Owner-scoped saved destinations for US ACH, US domestic wire, and crypto asset/network pairs present in ledger_assets. UI offers the customer's recorded ledger assets only. US bank destinations support USD (the production deposit and promotion ledger) and legacy USD:BANK as distinct assets; no conversion is performed. Crypto addresses have basic lexical checks only, not full blockchain validation.
- Bank routing-number checksum, account type and length checks. These checks are not bank ownership, ACH eligibility, sanctions or address verification.
- AES-256-GCM encryption of sensitive bank/wallet details with owner UUID and immutable destination UUID authenticated as associated data. API reads return only labels, asset/network and masked identifiers, never plaintext or ciphertext.
- Immutable destination versions. Saving changed details creates a new ID; existing requests keep their original version. Deletion/editing/archive and key rotation tooling are not implemented.
- Withdrawal request creation atomically inserts a request and holds the exact customer/asset units. Uses decimal strings and BigInt conversion with no rounding or cross-asset conversion.
- Request keys cover owner, balance account, asset, units and destination. Replays return the original reservation; changed contents conflict. API never takes a client-supplied customer ID or posting account.
- UI keeps a stable key and locks request details after an attempted submission; retrying an uncertain response uses that same key. Password clears after attempts. The request key and non-secret details are stored in the current browser tab; check server history before retrying or after a tab is closed. No claim of cross-device duplicate-intent detection.
- Customer cancellation is owner-only and idempotent. Held pending/reviewing requests can be cancelled. Approved/rejected/consumed requests cannot. Admin and customer state changes lock the same reservation header, with fund-release guards protecting the shared account. Cancelling does not create a debit.
- Customer history shows pending review, under review, approved/awaiting payment, rejected, cancelled or accounting debit recorded. Internal admin notes are not exposed. Current history is bounded to the latest 100 requests; it is not a full statement or notification service.
- The admin queue includes masked destination labels/methods. Only a Super Admin can approve or reject a request. A separately gated manual payout flow discloses full destination details to the assigned Super Admin, and records externally handled transfers and outcomes; it does not send or verify them.

## Private settings and rollout

- `WITHDRAWAL_ENCRYPTION_KEY`: a NEW independent 32-byte key represented by 64 hexadecimal characters. Provision through your private environment manager. Do not reuse/overwrite MFA_ENCRYPTION_KEY. Do not put keys in VITE_ variables or chat.
- Back up this key separately from encrypted data and tightly restrict access. Losing it loses access to saved bank/wallet details. There is no automatic key rotation/migration yet; do not silently replace it.
- `WITHDRAWALS_ENABLED`: absent/false by default. Only the exact string `true` permits new withdrawal requests, and destination encryption must also be configured. Turning it off still permits authenticated history and eligible cancellations. Destination saving is independently allowed when encryption and authentication requirements are satisfied.
- Changes require verified email, enrolled MFA, an MFA-verified session, correct origin and current password. Reads are session-bound. Both reads and writes are rate-limited.
- Apply all migrations atomically with `npm run db:migrate` before deploying the new API/admin queue. Review database role grants, backup/restore and multi-connection race handling in an isolated hosted test environment.

Do **not** enable live request submission just because the flag exists. This is internal request/hold bookkeeping, not production payout authorization. Remaining gates include operational liquidity/asset coverage, bank/wallet ownership and network-specific validation, jurisdiction/eligibility checks, per-request/daily limits and holds after destination changes, fee/payment terms, maker/checker controls, independent evidence verification, reconciliation/exception handling, key custody/recovery procedures and hosted concurrency verification.

## Deliberately not implemented

Automated payment dispatch, blockchain/bank verification, independent verification of completion evidence, fees, partial payouts, and automated provider calls. Approval keeps money held; it is not evidence that a payment occurred. No stock/swap/yield or deposit/provider settings were changed. Customer history links are added to Activity; pending requests are not fabricated as posted ledger transactions.

## Validation

Eight local PGlite/API tests exercise owner isolation, email/MFA/password/origin enforcement, authenticated encryption owner/version binding, routing validation, exact amounts, default-disabled gate, atomic request/replay/conflict, overspend prevention, cancellation, admin/cancellation conflicts, private-note omission, destination mismatch and immutable rows. Browser HTTP mocks exercise destination field clearing, disabled submission, stable-key uncertain-response retry, cancellation and light/dark 320–1440px layouts. These tests do not validate real banking, crypto addresses, provider uptime or multi-connection PostgreSQL concurrency.

## Reviewing full destination details

In the withdrawal queue, a Super Admin can reveal the full bank or wallet destination before or after review. A limited Admin with withdrawal permission can reveal it only for an assigned customer. The action requires verified email and an MFA-verified session; all authorized staff must also confirm their current password; each disclosure attempt that reaches the destination is recorded in the immutable `withdrawal_destination_review_accesses` table without storing the sensitive details. Viewing does not approve, prepare or send a payment; decisions and payout operations remain Super Admin-only. Apply migration 042 before deploying this feature. Only grant withdrawal permission and customer assignments to staff who need access to sensitive account details.

## Recorded withdrawal timeline

The withdrawal history page can open an owner-scoped, read-only timeline for each request. It shows recorded reservation events, review decisions and payout preparation/send/completion/failure/return records. It does not expose internal review notes, actors, destination details or payment/evidence references. A recorded approval is not payment; payout send, completion and return entries are operator attestations and are not independent proof of a transfer, receipt or external return.

Timeline events load newest-first in pages of 50. The cursor is bound to the selected withdrawal and preserves PostgreSQL microseconds and a deterministic tie-breaker; events with equal timestamps do not establish causal order. Pages are not a transaction-wide snapshot: changes may occur while browsing. Refresh the timeline to see current records. This is not an end-to-end deposit timeline, statement, provider reconciliation or proof of reserves. Missing entries are not proof that something did or did not happen externally.

The endpoint requires an authenticated owner session and returns 404 for someone else's or an unknown withdrawal. It performs no mutations. Test with isolated synthetic accounts and a real provider only under an approved test plan; local backend tests use PGlite and browser tests mock HTTP.
