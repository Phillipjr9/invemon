# Administrator sign-up notifications

## What was added

Every new `app_users` row now records one Administrator sign-up notification. Administrators see these in the Admin console under **Sign-up alerts** (`#admin`) and through the bell in the Admin header, which shows the unread count.

The Admin inbox shows the full sign-up profile recorded at creation time:

- full name, email address and account ID;
- country of residence and full residential address;
- investment goal, risk profile, planned monthly amount and selected plan;
- sign-up method (email/password, Google or created by staff);
- email verification state at sign-up and currently;
- MFA-enabled status and current access status;
- policy version, acceptance time and source;
- the assigned Administrator, when one exists.

Password hashes, MFA secrets, session tokens and security links are never selected or returned by this feature. The notice is a record of the sign-up submission; it is not proof of identity, funding, eligibility or email delivery.

## Scope and read state

The inbox follows the existing Admin customer scope:

- **Super Admin** sees every sign-up.
- A limited Administrator with the `customers` permission sees sign-ups for customers assigned to them.
- Other staff and customer accounts are denied (`403`).

Read state is stored per Administrator in `admin_notification_reads`. Marking a notification read, or marking all read, changes only the signed-in Administrator's view.

## Optional Administrator email alert

Set `ADMIN_SIGNUP_ALERT_IDS` to a comma-separated list of `app_users` UUIDs (never email addresses) to queue an internal email for each new self-service sign-up. The existing `email_outbox` worker delivers it using the new `admin_signup_alert` template, which repeats the complete sign-up detail block.

Because these emails contain global customer details, recipients must be in both `ADMIN_SIGNUP_ALERT_IDS` and `SUPER_ADMIN_IDS`, and must be an existing active account with a verified email address and enabled MFA. Scoped staff and ordinary users cannot receive these emails, even if accidentally listed. At delivery time the worker re-checks the explicit opt-in, Super Admin membership, active status, verification and MFA; otherwise the queued alert is marked `skipped`. Alerts are deduplicated per new account and recipient. The feature does not check SMTP/Resend configuration at sign-up, so alerts remain queued until email delivery is configured and the existing worker runs.

This email is explicitly internal: it says not to forward it and includes only the recorded sign-up data. Leave `ADMIN_SIGNUP_ALERT_IDS` empty to rely on the in-app inbox only.

## Storage and deployment

Migration **032_admin_signup_notifications.sql**:

- creates `admin_notifications` with one `signup` record per account and `admin_notification_reads` for personal read state;
- installs the `app_user_admin_signup` trigger on `app_users`;
- backfills existing accounts without duplicating notifications;
- extends the `email_outbox` type check with `admin_signup_alert`.

`server/schema-contract.json` was regenerated. No existing customer email behavior, balance, ledger, withdrawal or order record is changed.

## Validation and limits

`npm run test:signups` covers trigger capture, full-profile payloads, secret exclusion, Super Admin vs. limited scope, per-Administrator read state, cursor validation, migration backfill, explicit email recipients, delivery re-checking and the real registration route.

These are automated local tests against PGlite with mocked delivery. They do not prove hosted migration, real inbox delivery or production schedule execution. Apply migration 032 and deploy the matching application before relying on the inbox, and keep the existing controlled migration process.
