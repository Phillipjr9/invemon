# Promotional sign-up and referral bonuses

## Scope and conditions

Bonuses are credited to the customer's **USD ledger account** (`customer_liability`, the same account that funds the portfolio and withdrawals). They are real ledger balances with an equal balancing entry to a promotion clearing account, so total customer liabilities always equal the bonus funding side. They are not transfers from an external provider: no bank, card or chain settlement is claimed or implied. The clearing entry does not prove backing; independent funding and abuse controls are required before offering withdrawable bonuses.

Both programs are **enabled by default**: $1,000 signup bonus and $250 referral bonus **per participant** (the referrer and the invited person each get $250). A verified, MFA-session Super Admin can turn either program off or on and edit both amounts in **Promotional rewards** with their password; settings changes are revision-checked and audited. The allowed range is $0.01–$1,000,000.00 for both amounts (migration 041 raised the former $150 referral cap). Amounts use exact cents. Changes apply to future qualifying events and never rewrite an existing reward.

### Signup bonus

- A new self-service email/password or Google signup creates a signup reward using the amount configured at registration and immediately posts the ledger credit, so the money **appears in the new user's portfolio**. Staff-created accounts and preexisting users do not receive one automatically.
- The credit is **locked**: `ledger_spendable_balances.available_units` excludes pending signup credits, so the bonus cannot be withdrawn, traded, spent on inventory or debited by an admin adjustment until it is released. `total_units` and `reserved_units` are unchanged, so the portfolio shows the balance and explains the hold.
- A Super Admin approves or rejects the reward with their password and an audit note. **Approval unlocks the already-credited funds** — no new money is posted. Approval requires an active, verified recipient. **Rejection posts an exact reversal journal** back to the promotion clearing account and the amount disappears from the portfolio.
- Repeated identical approvals are idempotent; conflicting decisions are rejected because `promotion_decisions` is immutable.

### Referral bonus

- A verified, active customer creates a referral code in their dashboard. The invited person enters it **during new self-service registration** while the referral program is enabled. Codes cannot be attached to existing accounts; invalid codes fail the registration atomically.
- When an attributed invitee's **first** production deposit posts an actual credited journal while the program is enabled, the system credits $250 to both parties, using the amount configured when that deposit was credited, and records a system decision with no human actor. Sandbox invoices, pending payments and a provider status alone do not qualify. The first credited deposit is remembered even if the program is off; enabling later does not retroactively award it.
- Because referral credits are auto-approved, they are **withdrawable immediately**. Withdrawal still follows the existing controls: a verified email, MFA-verified session, accepted policies, a stable request key, an encrypted destination, reservation of the exact units and manual review before any payout.
- A Super Admin can still **claw back** a credited referral by rejecting it later (for example after a refunded funding deposit). The reversal is recorded in `promotion_reward_reversals` (decisions remain immutable), posts the exact opposite journal, emails the customer, and is excluded from the customer and admin totals so a clawed-back credit is never shown as withdrawable. Clawback **fails closed** if the customer no longer holds the funds, because the ledger commitment guard rejects a negative available balance; investigate manually in that case.

## Safety boundaries

Referral attribution prevents a single account from directly referring itself, but cannot reliably detect one person creating multiple accounts and funding their own referral. The Super Admin review queue shows the recorded first-deposit amount, gross and unreversed referral credits for both participants, and the number of invitees attributed to that referrer. It flags when gross referral credits exceed that deposit; this is an objective review cue, not proof of fraud, identity, settlement or reserves. Unreversed credits are historical credits, not current balances or an estimate of funds recoverable. Auto-approved referrals appear under Approved, not Pending. Leaving the referral program enabled requires a UI confirmation but does not prevent abuse. Review abuse and eligibility before approving signup bonuses, and monitor referral volume; the referral bonus is paid automatically on the invited person's first credited deposit, so a small qualifying deposit releases $250 to both sides. Decide and document a minimum qualifying-deposit policy, clawback process and appeal path before marketing the program.

Migration 041 adds `promotion_funding_accounts`, `promotion_reward_credits` and `promotion_reward_reversals`, redefines `ledger_spendable_balances`, `customer_activity_events` and the promotion functions, and adds a trigger on production deposit updates. The trigger's rows commit atomically with the deposit's credited journal, so a database failure in this path can roll back the deposit. Review and test with a backup and an isolated Neon branch under realistic concurrency before deploying; PGlite tests do not establish hosted behaviour.

Reward history is limited to 100 items per customer and is display-only; the portfolio balance is authoritative. Promotional history may prevent automatic account deletion because audit records retain foreign keys; counsel must approve retention, privacy and closure procedures. Nothing here is evidence of reserves, provider settlement or regulatory compliance.

## Deployment and tests

Apply migrations 033–034, 041, 048 and all earlier numbered scripts with the normal atomic migration runner, regenerate/verify `server/schema-contract.json`, then restore `RUN_DB_MIGRATIONS` to false. The migration activates both programs only where settings were never configured (revision 1) and preserves later Super Admin edits when reapplied. Withdrawals additionally require `WITHDRAWALS_ENABLED=true` and a configured destination-encryption key, so enabling promotions does not start payouts by itself.

`npm run test:promotions` covers default activation, $1,000/$250 amounts, Super Admin role/revision checks and later opt-out, stable referral codes, invalid-code signup rollback, the locked signup credit in the portfolio, approval unlocking, rejection reversal, auto-approved referral credits for both parties, immediate withdrawal of a referral credit, blocked withdrawal of a locked signup bonus, clawback of a credited referral, and disabled-program behaviour. Tests use isolated PGlite and local events; they do not establish hosted concurrency or real settlement.

## Reward email delivery

New rewards queue a pending notice with the amount captured at qualification; referral notices are separate for the inviter and invitee. Each approval, rejection or clawback queues its own notice. Messages state that bonuses are credited to the USD portfolio balance, that pending signup bonuses are locked until review, that approved bonuses are withdrawable, and that withdrawals still need verified email, MFA and manual review. They never include the other party's identity or the administrator's note. These are transactional emails, not optional marketing.

Outbox insertion is atomic with reward creation and decisions, so an outbox error rolls back the signup, deposit credit or decision. Dispatch after a decision is best-effort and bounded; configure and monitor the scheduled email worker described in `EMAIL_NOTIFICATIONS.md`. Pending notices are suppressed if a final decision is observed first, but concurrent decisions can still deliver out of order; the dashboard is authoritative. Provider acceptance is not proof of inbox delivery.
