# Expanded limited Admin access

Limited Admin remains a permission-scoped, assigned-customer operational role. Super Admin grants the existing five permission groups. Select all five for the full operational access requested; existing staff grants are not silently escalated by this release.

| Permission | Capabilities |
| --- | --- |
| Customers | Invite customers; resend setup links to assigned non-staff customers; inspect assigned customer records; audited balance credits/debits; update display names; revoke customer sessions; suspend/reactivate/archive customers; create/update investment plan metadata; assigned secure correspondence and notices; assigned support-ticket replies, internal notes and status changes. |
| Deposits | Assigned deposit monitoring and unpublished shared bank-instruction draft management. |
| Withdrawals | View assigned withdrawal requests and history. Only Super Admin may record review, approval or rejection; approval is not payout. |
| Orders | Assigned order recovery records and shared business inventory/pricing administration. |
| Analytics | Assigned-customer reporting. |

Shared inventory/pricing and bank drafts are business-wide configurations, not personal customer records. Customer assignment scope does not make them per-customer. Inventory evidence/register operations do not fund inventory. Unpublished bank drafts remain unavailable to customers.

## Explicit exclusions

Only Super Admin can make withdrawal review decisions, reassign ownership, create/grant/revoke Admin access, manage homepage team publication, browse the global account directory, inspect system operations/consolidated audit/email-delivery operations, or dispatch the administrative email queue. The limited Admin setup-link operation cannot target staff or an unassigned customer. Customer-management controls cannot operate on active staff or bootstrap/legacy Admin accounts. Balance adjustments cannot target staff accounts.

## Safety boundaries

Verified email and MFA-verified staff sessions remain required. Sensitive writes require current-password confirmation and audit context. Balance adjustments retain the deployment gate, exact asset precision, unique evidence, stable retries, atomic balanced journals, current-balance concurrency check and reserved-fund protection. An Admin credit is not provider-confirmed payment or proof of custody. Trading/withdrawal gates, current customer policies, customer security, destination checks and business inventory requirements remain unchanged. Neither this role expansion nor withdrawal approval initiates an external payout.

General support agents explicitly configured outside the limited-Admin role retain their previous access. Limited Admin support access is always assignment-scoped, even if the same ID is also in the legacy support allowlist. Super Admin gets support access with the same verified-email/MFA requirements.

Migration `030_limited_admin_customer_access.sql` updates the database customer-operation routine to permit assigned-customer account status changes while continuing to reject ownership changes. It does not create users, assign permissions, change balances or enable live financial features.

Validation includes positive/negative limited-Admin API tests, assigned-support isolation after reassignment, financial spending after manual credit, and updated browser checks for the newly available controls. Tests use isolated databases and mocked HTTP/email; no actual customer operations are used for validation.
