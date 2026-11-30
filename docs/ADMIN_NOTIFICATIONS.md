# Admin action attribution and notifications

> For the Admin-facing sign-up inbox and optional sign-up email alerts, see `docs/ADMIN_SIGNUP_NOTIFICATIONS.md`.

## Customer-facing behavior

Customer wording uses neutral labels at the user’s request: “Manual balance update,” “Account access updated,” “Account created,” “Setup links requested,” and withdrawal status labels. Internal Admin permissions, event keys and audit records are unchanged.

- Manual balance credits/debits now read **Manual balance update** in ledger history (and its JSON export), unified activity and the header inbox. Existing journal IDs/read state are preserved.
- New balance adjustments atomically enqueue a neutral account-update email. The message explicitly says this is a manual ledger adjustment, not a provider-confirmed deposit, payment or refund. Exact amounts/assets are available in authenticated activity, not copied into email.
- Withdrawal reviewing/approval/rejection titles, emails and email-history labels use neutral wording. Approval remains **not payment**; customer cancellation and provider payment events are not relabeled as Admin.
- Admin-created accounts, setup-link requests and staff-access changes enqueue distinct account-update emails and appear in customer activity. The setup notice confirms a request only, not delivery or a password change. Separate secure reset/verification links retain their existing expiry and handling.
- Support replies show **Support team**. New Admin support-status changes create a customer-visible, attributed thread entry atomically with the status update, even if the UI requested internal visibility. Actual internal reply notes remain private. Support updates are recorded in the support thread, not newly emailed by this change.

## Safety and scope

Migration **025_admin_notifications.sql** adds outbox triggers and replaces the activity view; it does not backfill emails. Stable operation IDs deduplicate adjustment/access notices. An outbox-insertion failure rolls back the underlying adjustment/staff operation. Provider delivery failure does not undo a committed change; its queued/failed notice remains available for retry through existing dispatch tooling. No new automatic retry scheduler is added.

Only safe event type, event reference and timestamp enter the new email payloads. Private reasons, evidence references, staff identities, permissions, passwords and internal support notes are not copied into customer notifications. Existing Admin audit records retain authorized internal details.

Passive Admin reads, bank-instruction drafts, inventory/pricing configuration and execution recovery requests are not fabricated as customer payments or account changes. Existing provider-confirmed settlement emails remain provider-attributed. This is not evidence of paid withdrawal completion or real inbox delivery.

The earlier email whitelist migrations also allow the new types because the migration runner replays migration files; otherwise a replay over already-created Admin notices would reject existing rows before reaching 025. Readiness contract regenerated to include the new routine/triggers.

## Validation and rollout

- Full automated test suite: **185 passing**.
- TypeScript, production build and whitespace validation: passed.
- All **17 mocked browser suites** passed.
- Regression coverage includes adjustment retry deduplication, customer-safe payloads, ledger/activity attribution, staff notice deduplication, support-status attribution, and rollback of money/staff events if enqueueing fails.

Not deployed or applied to hosted storage in this task. Production requires pending migrations **024 and 025** and matching application deployment, following the existing controlled migration process. No real customer transactions, account changes or emails were created for validation.
