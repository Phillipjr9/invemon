# Administrator payment email alerts

The alert system queues operational emails for authorized Super Admin accounts when:

- a crypto deposit passes provider verification and is credited to the production ledger; or
- a customer submits ACH/domestic-wire proof (the message clearly says this is a customer claim awaiting review); or
- an Admin confirms a bank transfer submission.

Emails contain a method, amount, status and submission reference only—never the proof document or bank-account details. Admins open the authenticated Admin → Deposits workspace to inspect records and proof. Alerts are transactional and are not controlled by optional customer email preferences.

## Configure and deploy

- By default eligible Super Admin IDs in `SUPER_ADMIN_IDS` receive alerts at their account email. Set `ADMIN_PAYMENT_ALERT_IDS` to a comma-separated subset of those UUIDs if you want a narrower recipient list. Non-Super-Admin IDs are ignored.
- Recipients must remain active, email-verified and MFA-enabled. Eligibility and allowlists are rechecked before delivery.
- `ADMIN_PAYMENT_ALERTS_ENABLED=false` pauses queueing/delivery. Otherwise enable the existing email delivery configuration: `RESEND_API_KEY`, `EMAIL_FROM`, `APP_ORIGIN`, and the scheduled notification worker.
- Apply migrations 056 and 057 before deploying the matching server application. Bank proof encryption additionally requires `BANK_TRANSFER_PROOF_KEY`; see `BANK_TRANSFER_PROOFS.md`.

The crypto alert is queued only after provider verification and ledger credit. Bank-proof alerts announce a submission, not confirmed receipt or a ledger credit. Verify bank settlement independently. Email delivery requires a working provider and scheduler; local tests cannot establish production mailbox delivery.
