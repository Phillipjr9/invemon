# Admin dashboard audit

Scope: current Invemon source and regression tests, compared with Chase's
`docs/super-admin-capabilities.md`. This is a code/local-browser audit, not a
production penetration test, production data review or certification of providers.

## Verified gaps fixed in this pass

- **Blank deposit monitor:** loading now starts on entering Deposits, with a
  loading announcement, explicit error, refresh retry and empty result state.
  Re-entering the workspace refreshes its bounded dataset.
- **Missing mobile exit:** the compact sidebar once again exposes Back to my
  account and Help & support, with touch-sized links.
- **Incomplete draft protection:** bank instructions, inventory and email batch
  password/acknowledgment now report dirty state to the shell and guard browser
  reload/close. Inventory protection includes pricing fields, not just the note
  and password. Bank dirty state compares the loaded/saved baseline.
- **Misleading refresh:** the shell button outside the overview/withdrawal queue
  now says Recheck Admin access and explains that each tool has its own refresh.
  It does not pretend to refresh every nested workspace. Access recheck still
  resets customer selection; the existing confirmation covers dirty operations.
- **Withdrawal triage:** search loaded requests by email, reference or asset;
  filter awaiting review, approved or rejected requests, with explicit loaded
  counts and no-match feedback. This does not change server authorization,
  financial state or the latest-100 limit.

## Remaining gaps / recommended next work

1. **Historical operational queues (priority: high):** withdrawal, deposit,
   execution, email and staff-history lists are bounded, rather than fully
   paginated archives. Customer directory and consolidated audit already have
   pagination. Add server-side filters and stable cursors for queues before
   presenting search as global. Never imply current local filtering searches old
   records.
2. **Staff handoff (high):** ownership changes are per customer. Chase supports
   atomic bulk handoff while retiring an Admin. Invemon needs an audited,
   previewed, idempotent handoff flow; do not silently reassign owners when
   revoking a grant. Also expose owned-customer counts before revocation.
3. **Read-only audit role (medium):** current roles are limited Admin and Super
   Admin. Chase has an auditor role. A real auditor requires server-enforced
   read-only capability checks, not simply hiding write buttons.
4. **Staff lifecycle visibility (medium):** directory lacks a consolidated last
   activity / owned customer count view. Initial creation password and explicit
   emailed setup exist, but there is no dedicated Super Admin direct password
   reset operation for an existing staff identity. Any such feature needs
   reauthentication, audit, session invalidation and root-account protection.
5. **Cross-workspace task routing (medium):** system counters are primarily
   informational. Add permission-aware drill-down links and server-backed queue
   totals instead of interpreting the latest 100 records as a global workload.
6. **Refresh consistency (medium):** individual tools have their own refresh
   controls; the shell is deliberately explicit rather than silently discarding
   nested drafts to perform a global reload. A unified refresh contract should
   preserve/reconcile uncertain writes and distinguish stale data from failure.

## Deliberate boundaries, not missing buttons to turn on

- No impersonation, synthetic transaction/activity generation, checking/savings
  products, force fills, force-release of order holds, or fabricated balances.
- Withdrawal approval is not payout; payment completion/refunds require verified
  provider evidence and appropriate server adapters, not a UI-only override.
- Bank details remain unpublished receiving-instruction drafts. They are not
  customer bank products or evidence of a bank integration.
- Worker configuration, migrations and secrets remain server/deployment tasks.
- Standalone support-thread access remains separately authorized; customer-record
  access permits scoped customer correspondence, not arbitrary private threads.

## Release and checks

This pass changes no database objects or financial permissions. Earlier pending
migration 031 is still required when releasing the email-opt-in changes from the
same branch. No production deployment was performed as part of this audit.

The 24-suite browser run passed after the navigation/draft/deposit fixes. After
adding withdrawal filters, all six Admin browser suites passed again, including
new regression checks for deposit autoload, mobile exit visibility, cancel/accept
of leaving an email draft, withdrawal search/no-match and review filters.
TypeScript and production build also pass. Browser API responses are mocked;
these tests do not establish production provider health.

## Queue access follow-up (local branch)

The administration API now supports scoped cursor pagination and server-side search for withdrawals, production deposits, and execution orders. Withdrawal search includes review-status filters. The reward review queue defaults to pending and supports status/search and older-page loading; the Super Admin email delivery monitor also pages by status. Customer assignment and permission checks continue to apply on each request, including cursor lookups. Queue cursors are based on immutable record IDs and database ordering by creation time plus ID, avoiding timestamp precision loss. Tests exercise over 100 records, tied timestamps, permission denial, and status changes during pagination.

System operations also shows database-wide counts for held reviews, prepared-but-unrecorded payouts, failed sent payouts awaiting a recorded return, pending rewards, refunded deposits with a prior credit, and expired emails. These are informational snapshots, not automated alerts or independent confirmation.

These pages are **not a transactional snapshot**: new records and status changes may occur while paging. Refresh to revisit the newest results; search and status filters are not an automated alerting system. The order exception checkbox filters only currently loaded rows. Email status, execution recovery, rewards, and deposit records do not establish inbox delivery, independent custody, transfer confirmation, or regulatory compliance. Other customer-specific histories, support lists, staff histories and some other views remain bounded. These changes do not add a reconciliation source, partial return or fee accounting, transaction limits, destination verification, statement generation, fraud monitoring, external alerting, automatic payout verification or backup restoration.

Migration `037_admin_queue_indexes.sql` adds queue-order indexes and is needed for reviewed rollout of this change. The full migration runner runs in one transaction; index creation can lock tables or take time. Assess duration and locking on an isolated production-sized copy, take backups and plan a controlled deployment. Substring searches and customer-scope predicates may still scan substantial data and require load testing and potentially specialized indexes for real volumes. No hosted schema or runtime configuration has been changed.
