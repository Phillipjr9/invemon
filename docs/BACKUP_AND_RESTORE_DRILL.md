# Backup and isolated restore drill

This is a proposed operational procedure, not evidence that backups, point-in-time recovery (PITR), retention, encryption keys or a restore have been verified. The repository alone cannot establish those facts. The service owner must choose the backup schedule, retention, recovery point objective (RPO), recovery time objective (RTO), access policy and provider-specific recovery method.

## Before an incident

1. Identify the actual production database and every other required durable store, and record their owners. Verify the provider's backup/PITR availability, restore window, encryption, region and retention in the provider console; a configuration flag or successful migration is not a backup. Arrange offsite or independent backups if the approved policy requires them.
2. Restrict backup access: database copies can contain password hashes, account details, security records and encrypted payout destinations. Encrypt backups at rest and in transit, log access, set retention and deletion rules, and keep recovery credentials and destination-encryption keys separately in an approved secret manager. Verify key recovery without posting or copying secrets into tickets, logs or chat.
3. Assign incident commander, database owner, security reviewer and payment/reconciliation owner. Agree on how to suspend customer writes, provider callbacks, email dispatch, scheduled jobs, payouts and trades during recovery. A restored database alone does not reconcile activity that happened externally after the recovery point.
4. Schedule an isolated drill. Record the backup timestamp, point-in-time, database/schema version, migration version and operator. Use synthetic test records whenever possible; protect any production-derived copy as production data, with limited access and an approved retention deadline.

## Restore drill

1. Obtain explicit authorization. Create a **separate isolated** database/project with a clearly distinct name, credentials and network access. Confirm the destination is not production before initiating any restore. Never point the production app or production workers at this test copy.
2. Disable app writes, workers, outbound email, provider calls, webhooks, payouts and trading in the drill environment. Do not copy production provider credentials into the drill. Use the provider's documented restore process for the selected backup/PITR point. Keep the restored copy inaccessible to customers.
3. Record restore start/end times and chosen recovery point without recording customer information. Confirm the recovery point and compare them with the approved RPO/RTO; failures must be owned and remediated, not marked successful merely because a restore completed.
4. Run the repository's schema-readiness checks against the isolated database using its own credentials. Run the queries below as a read-only user. Compare selected aggregate counts and timestamps against independently captured, access-controlled pre-restore baselines where available. Differences may be expected at the recovery point; investigate and document them. Counts and a balanced ledger do not prove completeness, ownership, external transfers or reserves.
5. With synthetic users and integrations disabled, test login/authorization and representative read-only account, audit and ledger screens in an isolated app pointed only at the restored copy. If testing writes is explicitly authorized, use disposable synthetic records and verify no emails, provider requests or production side effects are possible. Verify any required key recovery separately under the secret-management policy; do not expose destination details.
6. Have the incident commander and finance owner review results and outstanding gaps. Revoke drill credentials, destroy the isolated copy per policy, and record owner, completion and evidence location. Never restore a test copy over production as part of this drill.

## Read-only database checks

These examples assume the current schema and are intended for an authorized operator on the isolated copy. Run them with a statement timeout appropriate to the database size. They do not change data and must not be used as a substitute for reconciliation.

```sql
-- Each journal should balance per asset in signed atomic units.
SELECT journal_id, asset, sum(units)::text AS imbalance
FROM ledger_entries
GROUP BY journal_id, asset
HAVING sum(units) <> 0
LIMIT 100;

-- Journals with fewer than two lines, including journals with no lines.
SELECT j.id, count(e.line) AS line_count
FROM ledger_journals j LEFT JOIN ledger_entries e ON e.journal_id=j.id
GROUP BY j.id HAVING count(e.line)<2 LIMIT 100;

-- Aggregate activity only; do not export customer details as drill evidence.
SELECT (SELECT count(*) FROM app_users) AS users,
       (SELECT count(*) FROM ledger_journals) AS journals,
       (SELECT count(*) FROM ledger_entries) AS entries,
       (SELECT max(created_at) FROM ledger_journals) AS latest_journal;
```

Reconcile actual external payments and provider events separately using approved evidence and a recovery plan, including activity after the recovery point. Do not replay financial operations or release funds solely because these queries pass. If a restore is needed in production, use a separately authorized incident-specific runbook and independent review.
