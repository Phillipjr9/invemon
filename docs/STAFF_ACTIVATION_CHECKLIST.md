# Production verification and recovery follow-up

## Completed
- Hosted schema runner applied migrations 001–022 atomically.
- Production migration gate restored to false.
- Local API/database tests exercise granular permissions, revocation, invitations and immutable audit history.
- Setup-email provider rejection now propagates to the authenticated staff result without exposing account existence through public reset responses.

## Still requires an authorized operator
1. From the existing verified/MFA Super Admin session, open Users & staff. Use an owned test mailbox (not an invented email or an existing customer) for a customer invitation and a restricted staff invitation.
2. Confirm actual reset and verification email arrival; complete password setup, verification and MFA. Never paste links, passwords, recovery codes or authentication cookies into chat.
3. Confirm only selected workspaces are accessible. Attempt forbidden routes using that test account. Revoke access from Super Admin, confirm the old session fails, and confirm a new customer login has no staff access. Keep the bootstrap Super Admin unchanged.
4. Check setup resend after a delivery failure. The account remains saved; retry the existing account rather than creating a duplicate. Rate limits apply and new links replace old ones.
5. Test lost-authenticator login using one recovery code on the test account. Confirm replay fails. Password reset must not bypass MFA. Save recovery codes outside the browser; there is no email-only MFA reset.

## Money reconciliation — not verified by deployment
Compare actual NOWPayments payment IDs, network/asset, received amounts and final provider status with production payment records and ledger references. Check duplicate webhook idempotency and unresolved deposit exceptions. Reconcile withdrawal reservations, manual payout evidence and inventory against actual custody records. Do not manufacture a provider event, change balances, send a payout or claim settlement merely to pass a check.

## Remaining operational work
- Customer account suspension is separate from staff revocation and is not implemented by this feature.
- Staff audit/search is capped at 100 rows; pagination/export remains outstanding.
- Confirm alert routing for rejected emails, webhook failures, stuck orders and old withdrawal requests; source review alone does not prove alerts are delivered.
- Verify Neon backup retention and restore an isolated copy, preserving the separately secured MFA encryption key. No restore test was performed here.
- GitHub check for the release failed before running steps; remote CI is not a passing release signal. Resolve account/billing restrictions and rerun it.

No live inbox, authenticated browser, real provider settlement or disaster-recovery test is claimed by this checklist.
