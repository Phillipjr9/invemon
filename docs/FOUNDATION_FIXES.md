# Foundation audit remediation

Addresses F-01–F-05 in SYSTEM_AUDIT_FOUNDATION.md. These are implementation/local validation results, not a production security certification.

## Changes

- **Readiness:** the protected health endpoint checks a reviewed schema contract: 49 required tables/views, 336 column names, 35 routine signatures and 43 enabled non-internal triggers, through migration 024. Mandatory accounting/security schema is required even when money-operation flags are disabled; external integrations do not need credentials to pass schema checks. Missing objects produce safe names, not contents or credentials. The contract detects existence/signature/enabled-state drift, not malicious replacement of routine bodies or incorrect keys/data. Regenerate intentionally with `node scripts/generate-schema-contract.mjs` after schema changes and review its diff.
- **Password resets:** successful reset consumption, password update, session revocation, security audit insertion and deduplicated `password_changed` outbox insertion share one atomic statement. A bounded delivery attempt follows commit. Queue failures roll back the reset; delivery failures do not roll it back. Invalid/replayed tokens emit nothing. No password/link/token is copied into the email payload. Public reset-request responses remain generic.
- **Consent:** migration 024 adds append-only per-user/per-policy-version post-signup acceptance without rewriting signup evidence or backfilling consent. `#policies` provides explicit unchecked acknowledgments, document links opening separately, current state and history. Endpoints use the authenticated account, server version/digest/time and atomic audit. Repeated acceptance is idempotent. Existing exact-version/digest signup acceptance remains valid. New deposit invoices, internal quotes/trade acceptance, saved destinations and withdrawal requests require current consent. Reading balances/history, support, account access and cancellation do not. External order submission remains hard-disabled. Provider callbacks continue reconciling funds already sent and are not blocked by this new gate. Admin staff/correction operations are not personal consent on a customer's behalf. This workflow does not certify the policy drafts as legally sufficient.
- **Admin UI:** starts with no permissions, renders no privileged navigation until authorization succeeds, and treats missing permission arrays as empty rather than broad Admin access. Failed refresh clears access; successful refresh clears selected customer records and returns to Overview if the selected workspace is no longer authorized. Restricted staff do not mount the global deposit/order monitors. Tests hold the authorization response and assert no premature privileged navigation.
- **Login:** persistent normalized-email quota of 30 attempts per 15 minutes across source IPs, in addition to the existing IP limit and user-scoped MFA limit. Known/unknown emails get the same quota; raw email is not stored in the quota key. Successful authentication does not reset the bucket. Attackers can temporarily exhaust the same quota as a customer; this is bounded, not permanent lockout. It is not a replacement for infrastructure bot/DDoS protection, verified MFA or account recovery controls.

## Release order and limits

Apply the complete atomic migration runner through **024_policy_acceptance_history.sql** before deploying these routes/UI. This is an additive schema change; new policy APIs/export require it. The checked-in RUN_DB_MIGRATIONS production gate is available for an authorized rollout and must be reset to false afterward. No production migration/deployment, account change, acceptance, financial mutation or email was performed in this remediation turn.

Existing current signup consent is preserved. Invited/legacy users without it will be asked to choose explicitly before new financial operations. Never mark those users accepted in bulk to avoid the gate. Future policy content changes must use a new bundle version; do not reuse a version with a different digest.

## Validation

- Full local suite: **184 passing tests**.
- All **17 browser suites** pass with mocked HTTP, including held Admin authorization and explicit consent error/retry/persistence tests.
- TypeScript and production build pass.
- Readiness negatives cover missing financial/staff/consent tables, a renamed settlement column/routine and a disabled funding-email trigger.
- Password-reset tests cover exactly one notice/audit under concurrent consumption and complete rollback on outbox failure.
- Policy tests cover missing/stale consent, explicit booleans, owner-only acceptance, signup preservation, stale historical consent, idempotency, immutable evidence, account-deletion cascade, export, audit rollback and financial-route gates with cancellation still allowed.
- Password-throttle tests cover normalized known and unknown emails across source IPs, independent accounts and correct-password rejection while quota is exhausted.

Real PostgreSQL concurrency, actual inbox delivery, production key correctness, provider settlement and disaster recovery remain separate operational checks. The remaining staged system audit is not complete.
