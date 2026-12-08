# Investment console — secure correspondence and audit stage

## Current audit follow-up

The consolidated view now also includes payout preparation, destination access, sent/completion/failure/return attestations, reward decisions/reversals/settings, team changes and contact-setting events. It remains a selected metadata view rather than a complete financial audit, and the export includes loaded records only. Cursor timestamps retain PostgreSQL microseconds to avoid skipping events across page boundaries. These changes require the existing schema through migration 046; no new migration is added.

## Implemented

### Customer conversations

- Assigned Admins can start a secure conversation, post customer-visible replies, add staff-only internal notes, and close/reopen a conversation. Super Admin can operate across customers. The existing Customer records permission and actual ownership are enforced server-side; staff writes also require current-password confirmation and an internal reason.
- Customers read and reply only to their own open conversations through `/api/communications`. Caller-supplied customer IDs, staff flags and actor-role fields cannot grant access or author a staff message.
- Conversations and messages have 100-record keyset pages. The Admin panel is in the selected customer's operations workspace. Customers find **Secure messages** under dashboard **Activity**.
- Closed conversations reject replies until staff reopens them. Revisions detect competing writes. Stable request IDs deduplicate retries and reject changed details.
- Internal note content/reasons and staff account identities are not exposed through the customer endpoint. Internal notes are excluded from customer activity, emails and account exports. Customer export includes public message records and thread metadata, with explicit record limits.
- The existing support/helpdesk workflow remains separate with its original SUPPORT_AGENT_IDS permission. Secure investment correspondence does not silently grant access to private helpdesk tickets.

### Targeted notices

- Assigned Admins can publish a plain-text notice for one customer and withdraw it later using the loaded revision. Notices appear on the signed-in dashboard and in Secure messages. The top banner shows up to 10 notices; the correspondence panel shows up to 100 active, undismissed notices.
- A customer can dismiss their own notices. Dismissal persists per account and is not equivalent to staff withdrawal. A dismissal never dismisses another customer's notice.
- Staff can see withdrawn notices; withdrawal retains records and audit rather than deleting history. Notices cannot silently mutate old content: publish a new notice and withdraw the old one to correct it.
- Banner polling is every 60 seconds while the tab is visible. Dismissal refreshes both the banner and correspondence panel. Staff withdrawal may remain visible until refresh/poll.
- Content is rendered as React text, never injected HTML. No rich HTML, attachments, arbitrary broadcast or marketing campaign feature is included.

### Notifications and audit

- New public staff messages/conversations and notice publication atomically enqueue deduplicated, generic `secure_message` / `account_notice` emails. Content and internal reasons are not included. Provider acceptance does not mean inbox delivery.
- Customer replies, private notes, status changes, withdrawals and dismissals do not send new customer mail. Staff must refresh the selected customer's conversation to inspect incoming replies; no staff push/email-alert system is claimed.
- New public message/notice activity appears in the existing unified timeline/header inbox with neutral wording. Internal notes do not appear there.
- Operations counters include open secure conversations and active notice records.
- Super Admin **Audit log** supports source, action-text, actor UUID and inclusive UTC date filters, plus keyset pagination in batches of 100. It includes communication event metadata, never bodies or private reasons. The ordering includes source to disambiguate IDs across audit streams.
- **Export loaded audit events** downloads only loaded metadata with applied filters and `hasMore`; it is not advertised as a complete financial statement, cryptographic integrity proof or backup.

## Database and safety

Migration **027_secure_correspondence.sql** adds conversation/message, notice/dismissal and immutable event tables, the atomic command function, and activity view extension. Readiness contract regenerated. Earlier email whitelist migrations allow the new types so replaying the migration chain over already-enqueued notices remains valid.

Communication writes serialize with customer reassignment via the same per-customer advisory lock. The command re-checks limited-Admin ownership within the transaction. Message and event records are immutable. An outbox insertion failure rolls back the message/conversation or notice and audit event together; post-commit provider failure does not undo a saved message.

No payment, investment balance, order, return, legal acceptance or customer session is created by correspondence. No production transactions, account changes or real emails were used in validation.

## Validation

- **203 automated tests** passed, including 10 correspondence/audit regression tests against all migrations in PGlite.
- **20 HTTP-mocked browser suites** passed, including the new staff/customer correspondence flow and expanded audit filter/pagination/export coverage.
- TypeScript, production build and whitespace validation passed.
- Regressions cover ownership, role injection denial, internal-note privacy in every customer surface/export, duplicate and conflicting retries, conversation close/reopen, pagination isolation, notice dismissal/withdrawal, outbox rollback, responsive themes, stable retries, password clearing and unsaved-draft navigation protection.

## Rollout and remaining work

Not deployed and no hosted migrations applied. Pending migration chain is **024–027**, with matching application deployment required. New code must not run against the old schema.

Still pending from the wider reference request: bulk management tools, Auditor role and finer staff capabilities, richer contact/profile controls, global financial transaction search/statements, disputes/refunds, scheduled investment workflows, backup/restore and operational integrity reporting. These are not represented by nonfunctional buttons. This stage does not claim full Chase feature parity.
