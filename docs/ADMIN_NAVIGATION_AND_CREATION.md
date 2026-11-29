# Admin workspaces and direct account creation

The sidebar and overview use the same permission-filtered groups: Start here,
Customers & access, Money & trading, Website, and System & oversight. A desktop
search filters tools, while compact screens use a grouped native workspace
selector rather than a long wall of navigation buttons. No permissions are granted
by navigation visibility. Server authorization remains authoritative.

The Chase reference `src/components/admin/UsersTab.tsx` passes an Admin-entered
password to its create operation. Invemon now supports direct password creation
rather than mandating emailed self-setup. Use 12–128 characters. Share the initial
password securely outside email. Passwords are hashed, not included in audit
payloads, cleared after requests, and never returned in account records. A retry
after an uncertain save must re-enter the same password; changed credentials
require reconciling the saved account first. Email verification, MFA and policy
acceptance are not bypassed.

The **Send account email and verification link** checkbox starts unchecked.
Omitting `sendEmail` at the API also means false. No email configuration is needed
for direct creation. Explicit email opt-in requests the account-created notice
and verification link. When no initial password is provided, it also requests a
password-reset/setup link. Email opt-in requires configured delivery. Existing
**Send setup links** is a separate deliberate operation. Other security emails
and later sign-in notifications are unchanged.

Migration **031_opt_in_admin_creation_email.sql is required before production
rollout**. It makes the database's account-created notification trigger opt-in,
not just the HTTP link-request code. Existing queued emails are not cancelled.
Do not deploy only frontend changes. Retain migration checksums for 001–030.

Limited Admin customer ownership and role restrictions are unchanged. Initial
passwords are never part of durable management-event JSON. Event data records
only whether a password was provided and whether email was selected. Normal
request-id, revision, password-confirmation and audit safeguards remain in place.
