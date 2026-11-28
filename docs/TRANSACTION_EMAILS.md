# Transaction email notifications (018)

## New recorded-event notifications

Migration `018_transaction_emails.sql` enqueues these transactional emails:

| Event | Trigger source | Meaning |
| --- | --- | --- |
| Internal crypto trade settled | `dealer_trades` insert | Atomic internal exchange completed; no blockchain transfer or securities purchase |
| Withdrawal requested | `withdrawal_requests` insert | Request recorded and funds reserved; no payout sent |
| Withdrawal under review | customer-linked `admin_review_events` insert | Review update only |
| Withdrawal approved | customer-linked approved review | Approved for manual processing, NOT paid; funds remain held |
| Withdrawal rejected | customer-linked rejected review | Reservation released; no payout/deposit |
| Withdrawal cancelled | customer cancellation reservation event | Reservation released; no payout/deposit |

Queue inserts share the same database transaction as the event. A failed outbox insert rolls back the financial event, including trade journals/inventory or withdrawal holds. Unique event keys prevent duplicates for same-quote trade retries and same-request withdrawal/cancellation retries. Each accepted admin review revision has its own message. No emails are backfilled for historical events when the migration runs. Existing non-customer generic reservations do not receive customer withdrawal emails.

Payloads contain only reference ID and event timestamp, never amounts, balances, wallet/bank details, staff notes or evidence. The sender looks up the recipient from the stored user, not browser input. Emails link to the account for full details and explicitly advise checking current status: delayed review messages may no longer reflect the latest decision. These are transactional notices, separate from optional sign-in/support/workspace preferences. No paid/completed-withdrawal or verified-deposit receipt is emitted, because these workflows do not supply independently verified payout/deposit completion evidence. Legacy disconnected external-execution settlements do not emit the internal-dealer trade notice.

HTML and plain-text templates reuse existing static artwork. Updated security/welcome/shared footer wording no longer claims the entire account service is a simulation; archived demo-workspace emails still accurately describe the archived simulation. The notification history UI labels the new events, including approval-not-payment.

## Delivery and deployment

Uses the existing Resend email integration; no new provider or trading integration. Trade, withdrawal-request/cancel and admin-review routes make bounded best-effort delivery attempts AFTER commit. Delivery errors cannot roll back a completed operation; pending messages stay in the durable queue. Each attempt sends at most three pending messages, so backlog can delay a new notice. Direct database events queue messages but do not perform network calls.

The existing sender requires private `RESEND_API_KEY`, verified `EMAIL_FROM`, and HTTPS `APP_ORIGIN`. Never put credentials in chat, source, VITE variables, or logs. Provider acceptance is not inbox delivery. Existing retries use a stable outbox ID/provider idempotency key, leases, five attempts maximum, and expiration after 23 hours. Failed/expired messages remain visible in email history; there is no infinite replay or promise of guaranteed delivery.

Deploy compatible sender code BEFORE applying migration 018 (or pause financial writes and email workers during rollout). An older sender does not recognize these new types. Review backup/restore and target DB first. Then apply all required numbered migrations through 018 using the reviewed migration runner. Reapplying is tested atomically. Code deployed before the migration keeps operating with prior notification coverage until triggers are installed. Do not roll back to the old sender while new message types remain pending.

For unattended retries, configure an authorized scheduler to call `/api/email-dispatch` using `Authorization: Bearer <CRON_SECRET>`; the secret must be at least 32 characters and stored privately. The worker does not accept user-selected recipients or financial instructions. No scheduler, secrets, paid plan, production schema, or production provider settings were changed here. No cron was silently enabled: choose frequency/capacity for the three-message batch limit, provider limits, and 23-hour expiry. The repository still has no built-in retry schedule.

## Validation

Tests cover all new rendered templates, stored-recipient delivery with optional opt-outs, financial-event atomic enqueue, same-quote/request/cancel duplicate protection, customer isolation, no staff/bank detail leakage, approval-not-payment, and rollback of both trades and withdrawal holds on queue insertion failure. Existing sender tests cover worker authentication, transient/permanent errors, leases, stale expiration and idempotency. Provider calls are mocked. No production email, real trade or payout was sent during implementation.

Browser validation requires a local Chromium installation; the current sandbox lacks it. No fresh browser pass or real inbox delivery is claimed.

## Funding notifications (023)

Adds `deposit_credited`, `payment_failed`, and `payment_expired` with HTML/plain-text templates and customer email-history labels. These are required transactional notices, not optional marketing preferences.

- A production funding request's first persisted `credited_journal_id` queues its deposit-credit notice atomically with the reconciled journal. A signed callback or provider status `finished` alone cannot trigger a credit email.
- Production provider-status transitions to `failed`/`expired` queue a reported-status notice only while no credit exists. Messages explicitly instruct checking current status, do not promise refunds and do not claim no funds were sent.
- Event keys deduplicate per request and notification type, even across repeated status transitions. Sandbox events and historical rows are not backfilled. Customer amounts, bank/wallet details and provider secrets are not copied into email payloads.
- Production callbacks make a bounded best-effort send after saving the event. Queue insertion failure rolls back the financial credit; provider email delivery failure does not roll it back. Failed callbacks are reported notices, not independently verified settlement evidence.
- Migration 018's allowed-type constraint now includes the added types so complete migration reapplication cannot reject existing new-type outbox rows.

Release: apply the complete migration runner through 023 and deploy this compatible sender together during a controlled rollout. Migration 023 is additive. Do not run the new trigger with an older sender. This change has not yet been migrated/deployed to production.

Automated tests cover exact-once enqueue/replay, no notice from provider `finished` alone, credited-vs-failed suppression, sandbox exclusion, stored recipient delivery, transaction rollback on queue failure, templates and migration reapplication. All provider calls are mocked; real inbox delivery is not certified.

Still separate operational requirements: configure a secure external scheduler for `/api/email-dispatch` at an interval/capacity that drains three-message batches before the 23-hour expiry, and implement authenticated provider delivery/bounce tracking if inbox outcomes are required. Neither a scheduler nor provider-webhook credentials are silently created by this change. Actual withdrawal-paid notifications remain gated on implementing and recording a genuine payout-completion event; approval remains explicitly not payment.

### Hosted activation

The pre-release note above is superseded: source `50eca954e75a7e88a6216ff04d0478ddd190adf7` was first deployed READY/PROMOTED as `dpl_DJYGQP99VrCn8wTwhzhg2SGbXa1c` before installing the triggers. The complete hosted migration runner then applied 001–023 atomically in `dpl_Gfr4gE579AYXkP5XsKXoGAKZqhmP` (build logs confirm `023_funding_emails.sql`). RUN_DB_MIGRATIONS was restored to false immediately after starting that build. Final deployment `dpl_D3xXUxmh21BshETxjE7EBFLjcvYH` was verified READY/PROMOTED with www.invemon.org assigned.

Fresh email/migration tests, all mocked browser suites, TypeScript and build passed during activation. No production payment events, balance changes, payouts or historical email backfill were performed to test this release. Actual inbox delivery is still unverified. This activation does not configure automatic retry scheduling, bounce/delivery tracking or a paid-withdrawal completion workflow.
