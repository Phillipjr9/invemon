# Super Admin dashboard capability audit

## Finding

The original overview primarily summarized the latest 100 withdrawals. Most financial controls already existed in sub-workspaces, but there was no system status view, central email delivery monitor, consolidated operational audit, or browsable account directory. Customer lookup required a known email fragment or account ID. The horizontal workspace navigation also made off-screen sections easy to miss. A percentage of missing functionality cannot be established from the UI alone; the table below maps actual supported routes instead.

This audit is based on the repository, not a production screenshot or a hosted permissions/configuration check. No hosted changes or real customer email sends were performed.

## Capability inventory

| Capability | Existing implementation | Dashboard outcome |
| --- | --- | --- |
| Analytics | `admin?view=analytics` | Existing overview charts retained; actual 30-day records, not fabricated revenue/AUM |
| Deposit reconciliation | `admin?view=deposits` | Existing production monitor retained; provider identifiers, attention status and journal linkage; no credit/refund override |
| Withdrawal reviews/history | `admin` queue/history and review POST | Existing review, approval-held, rejection-release and internal history retained; approval is not payout |
| Customer balance/history/corrections | account/customer-workspace views, balance-adjustment POST | Existing detail workspace retained; correction requires password, expected balance, stable ID, evidence and Super Admin |
| Account discovery | Existing search-only customers view | Added Super Admin-only `directory` view, 30-account keyset pages, Browse/Load more controls; existing search still available |
| Account creation/access/setup | staff view and staff-management POST | Super Admin Users & staff retained; limited Admins with customers permission now have scoped My customer invitations; no implicit verification, consent or MFA completion |
| Inventory/pricing | inventory view/action | Existing asset/account registration, rate/pair configuration and audit controls retained |
| Bank instructions | funding bank-status/bank-update | Existing draft workspace retained; publication is not implemented |
| Email delivery | Customer notification history and secret-protected dispatcher | Added Super Admin delivery monitor, status filter, attempts, generic error, next attempt and provider-acceptance time; payloads/security links excluded |
| Due email processing | Existing leased/idempotent dispatcher | Added session-authenticated, Super Admin-only, password-confirmed batch action (maximum three eligible messages); intent audited before dispatch; existing consent/backoff/expiry/attempt caps preserved |
| Cross-workspace audit | Separate immutable review/adjustment/staff/inventory records and security log | Added bounded consolidated view of latest 100 events with source, action, recorded account/actor and subject reference; private payloads/notes omitted |
| System/configuration status | Secret-protected health endpoint and scattered feature flags | Added session-authenticated Super Admin system view: required schema objects, safe configuration booleans and actual queue/account totals; no credentials |
| Support | Separate support route and SUPPORT_AGENT_IDS authorization | System view shows whether current account has permission and links to existing support workspace; Super Admin does not automatically bypass separate support authorization |
| Execution dispatch/reconciliation | Secret-protected order-worker route, approved server adapter allowlist | Existing read-only order exception workspace retained; operations view explains server-only worker boundary; no adapter currently approved in source |
| Expired authentication cleanup | Secret-protected maintenance route, write flag, bounded batches | Remains server-only; configuration flag visible; no database deletion button added |
| Customer policy acceptance, MFA and password change | Customer authenticated workflows | Not converted into Admin overrides; setup-link request is the supported assisted-access path |

## New UI and API boundaries

- Added **System operations**, **Email delivery**, and **Audit log** navigation/overview shortcuts for Super Admin only. Read APIs enforce Super Admin independently of UI visibility, verified email and MFA.
- Added a paginated registered-account browser inside Customers. Pagination is by stable UUID order, not registration date. Only ID, email, verification timestamp and creation timestamp are returned.
- System counts are across stored records, not estimated totals or limited-list counts. Active database staff excludes environment-only grants. Schema checking uses the existing full readiness contract; flags do not certify external-provider readiness or running schedules.
- Delivery lists are latest 100 matching records, audit is latest 100 combined events. These are explicitly bounded monitors, not complete exports or unlimited searchable archives.
- New delivery action processes due messages only. It cannot replay accepted messages, reset terminal errors, refresh expired security links or bypass consent. Provider acceptance is not inbox delivery.
- Navigation wraps on desktop and becomes a two-column grid on small screens so every authorized section remains discoverable.
- Existing neutral customer-facing notification wording is preserved; these new Admin screens are restricted operational interfaces.

## Still unavailable / not fabricated

Paid withdrawal completion, refunds, customer bank-instruction publication, forced order fills/cancellations/releases, direct provider-payment status overrides, account deletion/suspension, arbitrary customer profile editing, arbitrary transaction creation and financial-readiness certification do not have safe supported Admin workflows in this repository. They were not presented as working buttons. Full audit/outbox search and export, provider bounce/delivery tracking, scheduled retry verification and live inbox testing remain outside this implementation.

## Validation and rollout

Full automated suite: **190 passing**. TypeScript, production build and diff whitespace checks passed. **18 HTTP-mocked browser suites** include the new operations flow: status view, email filtering, acknowledged batch/password clearing, audit failure/retry/plain-text rendering, directory pagination, restricted-role navigation and 320–1440px light/dark layout.

New APIs use existing tables and require no additional migration beyond pending **024/025** from earlier work. Matching application deployment and those pending migrations are still needed; no production rollout was performed here.

## Limited Admin customer creation (follow-up)

The `customers` permission now includes customer invitation creation. Limited Admins see **My customer invitations**, can create customer-only accounts with no staff permissions, and can search their own creation records. The server filters this invitation list and history by the creating actor. They cannot create Admins, change staff access, or directly resend setup links. Super Admin retains those controls. This is creator attribution from immutable management events, not an owner-assignment/transfer system. Existing Customer records permission still provides the pre-existing broader financial lookup capability; this change does not claim tenant isolation across every Admin API.

Invitations require verified email, MFA, fresh password confirmation, configured email and a stable operation ID. Account owners set their own passwords using expiring links; no funds, verification, sessions or legal consent are fabricated.

## Superseding investment-console stage

Migration 026 and its implementation now add real customer ownership assignment/reassignment, restrict limited-Admin financial APIs to assigned accounts, and add customer display-name/access/session and investment portfolio record controls. The earlier statement that ownership is creator attribution only is superseded. `INVESTMENT_CONSOLE_IMPLEMENTATION.md` is the current scope and rollout record; full Chase parity remains incomplete.
