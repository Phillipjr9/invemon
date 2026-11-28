# Investment console implementation — stage 1

## Scope and status

The user requested the Chase administration feature set adapted to investment options, excluding checking/savings products. This is **not full Chase parity**. This stage implements the customer/ownership/access and investment-record foundation; the remaining work is explicit below. No hosted migration, deployment, real email or financial operation was performed.

## Implemented

- Super Admin assigns, reassigns or unassigns customers to eligible verified/MFA-enrolled staff with Customer records permission. Assignment changes are revision-checked and audited.
- Existing invited accounts receive creator ownership through immutable creation events; future invitations assign ownership in the same transaction. Reapplying migration does not overwrite reassigned owners.
- Limited Admin customer search, customer account/workspace, deposits, execution orders, analytics, withdrawal queues/history/reviews and investment management are scoped to assigned customers. Super Admin retains cross-customer access. Scoped writes re-check ownership inside the database transaction.
- Customer display-name updates with expected-profile conflict detection. This is not arbitrary JSON or email/identity editing.
- Standalone session revocation for an assigned customer, with fresh staff password confirmation and audit.
- Super Admin suspension, reactivation and archival. Archive is not hard deletion: financial/audit records are retained. Access changes delete customer sessions. Session reads, password login and a database session-insert/update guard prevent suspended/archived accounts from obtaining usable sessions, including through concurrent issuance. Staff/self-access targets are protected.
- Investment portfolio records with **Crypto**, **Diversified**, and **Goal-based** options. Create, rename, pause, reopen paused records and permanently close records. Closed records cannot be reopened. These are administrative planning records, not bank products or proof of funded brokerage accounts.
- Customer Portfolio page displays its own records. The account export includes them. No customer-supplied user ID changes the scope.
- New customer-management history and unified customer activity, with neutral customer labels and no internal reason disclosure. Customer-affecting changes enqueue a generic account-update email atomically. Internal ownership changes remain in staff audit only.
- Stable request IDs, immutable audit, expected-state/revision checks and locked retry details. Outbox failure rolls back the operation, including portfolios and access changes. No money moves and no trades execute through these controls.

## Important boundaries

Pausing/closing a portfolio changes its administrative record only. It does not suspend customer-wide trading, liquidate positions or free reserved funds. Funds remain in the existing exact-unit ledger, not duplicated into a portfolio balance. No allocation, custody, managed investment mandate or performance calculation is claimed.

Limited Admin permission to create customers is part of `customers`; it does not authorize staff creation or staff-role changes. Super Admin retains setup-link assistance and ownership/access-state controls. Existing support permission remains separate in this stage.

Suspended or archived users must contact support by the published external contact methods; authenticated dashboard/support access is unavailable while suspended. Financial records are not erased. Re-enabling an account does not restore old sessions.

## Remaining reference features

| Feature group | Remaining work |
| --- | --- |
| Customer management | Broader verified contact/profile changes, batch controls, dedicated closure-review workflow |
| Ownership/staff | Read-only Auditor role, bulk reassignment, more granular capabilities and staff lock messages |
| Investment accounts | Actual asset allocation/subaccounts, eligibility/mandates and provider-backed brokerage/execution integrations; no checking/savings/cards/loans |
| Transactions | Global searchable/exportable financial ledger, lawful statements; no fabricated history or arbitrary rewriting of posted records |
| Operations | Verified transfers/refunds, disputes, scheduled investment instructions and controlled reconciliation workflows |
| Messaging | Admin-initiated secure customer messaging and targeted dashboard notices, beyond existing support replies |
| Audit | Full pagination, richer filters/search, export and integrity reporting beyond bounded recent history |
| Settings | Controlled enrollment/recovery settings, runtime/session telemetry, reviewed backup/restore and disaster-recovery workflows |
| Simulator features | Impersonation, generated balances/returns/history, raw JSON overwrite and environment reset are not implemented as production controls |

## Validation and rollout

Migration **026_investment_customer_console.sql** is additive and requires earlier migrations, including still-pending 024/025. Readiness contract regenerated. Fresh and replayed migrations are covered. Schema-dependent authentication tests now use the complete migration chain rather than obsolete partial schemas.

Full automated suite: **193 passing**. TypeScript, production build and whitespace checks passed. **19 HTTP-mocked browser suites** cover new investment controls, stable retry/password clearing, suspension display, restricted-role controls and 320–1440px light/dark layouts. API/database regressions cover ownership, reassignment loss of access, staff protection, portfolio isolation, no invented balances, suspended session issuance and transaction rollback when notification insertion fails.

Deployment must coordinate pending migrations **024–026** with matching application code. Running new code against the old schema is unsupported. No production completion or full feature parity is claimed.

## Subsequent stage

Secure Admin-initiated conversations, private staff notes, customer replies, targeted dashboard notices/dismissal/withdrawal, and audit filtering/pagination/loaded-results export have since been implemented. See `SECURE_CORRESPONDENCE_AND_AUDIT.md` for the current stage, validation and pending migration 027. The remaining-feature table above records the stage-1 boundary, not the latest status.
