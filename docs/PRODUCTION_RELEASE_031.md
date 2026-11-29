# Production migration 031 — completed

This release record supersedes the pending-migration notes in the Admin and user dashboard audit documents.

## Source and deployment

- Released source: merged PR #14, commit `a8729bb9d7cfe2aaf12d545b7301365d047cb345`.
- Vercel production deployment: `dpl_9WRtSU4o8qs7yfRmX2nVn2oyLP7V`.
- Deployment URL: `https://invemon-nres8kayb-codeing5.vercel.app`.
- Confirmed state: `READY`, `PROMOTED`, no alias error.

## Procedure and evidence

Used the existing explicitly gated production migration build. Temporarily set production `RUN_DB_MIGRATIONS=true`, created the deployment from the exact already-merged commit, then restored the project setting to `false`. No deposit, withdrawal, trading, email-provider or balance-adjustment configuration was changed.

The existing runner reapplies the complete numbered schema in one transaction; this was not a standalone SQL execution. Build logs explicitly confirmed:

```
Applied 031_opt_in_admin_creation_email.sql
Neon schemas applied atomically. Live-money services remain disabled.
Deployment schema verified: 61 tables/views, 411 columns, 44 routines, 52 enabled protection/event triggers.
```

The runner's generic live-money log is not an assertion about all existing production flags. This operation preserved their pre-existing values.

## Effect and limits

The database account-created email trigger now requires `payload.sendEmail` to be explicitly true for `user.create`. The deployed API already defaults email requests to false. Other security/transactional notifications are unchanged. Existing queued messages are not retroactively removed.

Before deployment, the migration reapplication test passed and all 36 Admin API tests passed, including default/omitted-email creation with no outbox message or setup token, explicit opt-in, password hashing and idempotent retries. These run against the local test database with mocked email delivery. No real customer was created and no real email was deliberately sent as a production test.

Production evidence consists of successful migration execution, schema verification and promoted deployment—not an authenticated end-to-end creation test or inbox-delivery confirmation.
