# Customer history and status improvements

## Scope

Customer deposit history now separates a recorded ledger credit from the provider-reported state and unresolved reconciliation. A provider status is not a ledger credit, independent custody verification, or evidence of payout. A finished request without its linked credit is flagged for reconciliation. Raw provider identifiers, checkout URLs and internal evidence are not returned by this endpoint. Resume checkout remains unavailable because invoice validity and safe resumption have not been verified with the provider.

Deposit, withdrawal and internal-trade histories have owner-scoped keyset pagination; a stable `(created_at,id)` cursor handles ties. New entries can appear between requests, so refresh to see recent activity; this is not a frozen snapshot, tax statement, or reconciliation. The unified timeline supports UTC date and event-type filtering and an export of loaded entries; it is not a complete transaction statement. Individual deposit, withdrawal and trade histories do not yet have search or date filters. `db/038_customer_history_indexes.sql` adds indexes; inspect locking and runtime before production migration.

Balance hiding in this browser also masks deposit/withdrawal history and recorded account amounts. Amounts typed into forms remain visible; this is a local display preference, not an access-control or cross-device privacy feature. Promotional bonus amounts and totals are masked when the setting is enabled.

An attempted withdrawal's idempotency key, destination ID and amount are saved in the current tab's session storage before sending. Passwords and full destination details are never stored. A reload restores the same locked request and retry key; the server's idempotency rules still apply. If storage is unavailable, a new submission is blocked. Closing the tab, clearing browser data, another tab or device, or storage failure can lose the retry state; check history and contact support before any new request if an outcome is uncertain. A retry may remain locked after a definitive error; contact support if the same details cannot be retried. This is not a universal duplicate-intent solution.

## Remaining work and deployment caveats

Provider-verified payout reconciliation, payout fees and partial returns, network/ownership verification, controls/limits and cooling periods, self-service email/address changes, passkeys, historical performance/cost basis, searchable statements and tax reports, comprehensive activity coverage beyond manual payout and support updates, guaranteed support email delivery, reward fraud/reversals, resume checkout and real-device/screen-reader review are not implemented by this change. Stock brokerage, recurring investment, funded goal progress and income products require actual product, provider, compliance and accounting design, not placeholders. Identity remains deferred. Do not change the existing single-Super-Admin review policy or introduce approval for deposits or trades.

Browser tests use mocked HTTP; database tests use an isolated local database. Neither validates real provider accounts, email delivery, payout evidence, custody, production configuration or deployment. Optional GTM remains allowed on sensitive pages only after opt-in, as previously directed, and the container still requires a security review.
