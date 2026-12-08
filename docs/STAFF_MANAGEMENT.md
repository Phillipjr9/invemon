# Users & staff management

Super Admin → Users & staff provides customer invitations, limited-admin invitations, assignment, permission editing, revocation, setup-link resend, account search and immutable management history. Accounts and management events load in separate pages of 100; use the load-older buttons or search by email fragment or exact UUID.

## Account creation

Choose **Invite a user by email** under Super Admin → Users & staff or, for a limited Admin with customer permission, My customer invitations. Enter a name, email and management reason, then confirm and send. Super Admin can choose customer or explicitly permissioned limited Admin; limited Admins can invite customers only. Direct password-based account creation remains a separate choice and does not send mail unless opted in.

An invitation creates an unverified account with a random, unshared password and requests a branded invitation with a single-use password setup link and a separate email verification link. Both expire after 30 minutes; the recipient chooses their own password. An additional account-created notice may be sent. Staff must enroll an authenticator and sign in with MFA before staff access is authorized. No invitation verifies email, accepts policies on the recipient's behalf, posts money, or creates a customer session.

Invitations require the existing configured email service (`RESEND_API_KEY`, `EMAIL_FROM`, and `APP_ORIGIN`), a verified sender domain, and working delivery. Configuration presence or provider acceptance does not confirm inbox delivery. If the account was saved but a link request was unconfirmed, check with the recipient before using **Send setup links** on that existing account rather than creating a duplicate. An unconfirmed send may still arrive and its link remains usable until expiry, consumption or replacement; new requests replace earlier links and are rate limited. Repeating a creation request after an uncertain response can also reissue links. Setup links are direct sends, not durable queued retries; provider acceptance, delivery, bounce and complaint tracking are not the same thing. Test with an owned mailbox before relying on production delivery.

## Roles and enforcement

- Bootstrap Super Admin IDs remain server-managed in SUPER_ADMIN_IDS. This UI cannot create a new Super Admin, remove bootstrap Super Admins, or change the current actor's own staff access.
- Legacy FUNDING_ADMIN_IDS retain their existing broad Admin permission set until a database grant/revocation exists for that user.
- A database staff_access row takes precedence over the legacy Admin environment list. An inactive row explicitly revokes staff access; it does not delete or suspend the person's ordinary customer account.
- Staff permissions: customers (selected customers' balances, deposit history, trades, withdrawals, corrections), deposits (global production deposit monitor), withdrawals (assigned queue/history; decisions require Super Admin), orders (recovery records), analytics (aggregate record counts).
- Limited Admin never grants staff management, balance adjustment, inventory/pricing administration, bank drafts or the separate support-desk role. Customers permission intentionally includes read-only financial records; it is not a redacted support role.
- Permissions are loaded from the database on each authenticated request, not from browser storage or a long-lived token claim. Grant/revoke operations delete the target's existing sessions atomically. Already admitted in-flight requests are not retrospectively canceled.
- Empty active limited-admin permission sets, unknown permissions, invalid roles and stale revisions are rejected. Every write requires the acting Super Admin's password and a 10–2,000 character reason. Request UUIDs make identical retries idempotent; payload changes under the same ID are rejected.

An account operation never automatically modifies customer finances. This increment does not implement full customer-session impersonation or simulator funds.

## Release

Apply migration 022_staff_management.sql using the complete atomic migration runner before deploying code that exposes Users & staff. The existing production migration build gate may be used only for an explicitly authorized production migration, then RUN_DB_MIGRATIONS must be reset to false. This increment has not itself been deployed or migrated in production.

Pre-022 authentication tolerates an absent staff_access table only to retain the explicit existing environment roles. Other database failures fail closed. Creating/managing database staff requires migration 022 and is not silently emulated if tables are missing.

## Checks

Automated database/API coverage includes invitation validation, role denial, no financial/legal/email/MFA side effects, invitation retry safety, unknown permission rejection, self/bootstrap protection, runtime permission enforcement, session revocation, environment-role revocation precedence, stale revisions and immutable management events. Browser tests cover creation, conflict/password handling, explicit grants, restricted navigation and 320–1440px light/dark layouts with mocked HTTP. Local tests do not establish real email delivery or production authorization state.

## Hosted activation and follow-up

Migration 022 was applied successfully with the complete atomic runner in deployment `dpl_2D9GJVYG8vuTLHmN8D1yFNeXkv4X`, source `f3cea41ba00e4c408c6612fa511e838768214a34`. The production migration flag was immediately restored to false. This supersedes the pre-release note above.

Follow-up hardening distinguishes provider acceptance from a rejected setup-email request internally. Staff see `retry_required` when a send is unconfirmed; public password-reset responses remain generic. Provider acceptance still does not establish inbox delivery. No production invitation, role change or financial mutation was used to verify this release.

Final production deployment `dpl_CP5nfRxJ1odFzFqUjeDSsBAqUi3f`, source `95a71709686e45ea7b31f0c27a813f39aa0709b8`, was verified READY/PROMOTED with www.invemon.org assigned. Full local tests, browser suites, TypeScript and build passed after the email-outcome correction. Authenticated production invitation/MFA/revocation and inbox delivery remain operator checks; see STAFF_ACTIVATION_CHECKLIST.md.
