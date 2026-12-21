# Statements and activity generation

Two staff/customer tools ported in concept from the Chase-style reference app and
re-implemented against Invemon's immutable double-entry ledger.

Neither tool introduces real money movement: no real trades, deposits,
withdrawals, custody or investment returns are created.

## Customer PDF statement

Where: **Dashboard → Activity → Account statement** (and the statement button on
the Account activity panel). Requires a signed-in customer account with a server
user ID.

What it does:
- Loads the customer's own ledger balances (`balances`), paginated posted
  ledger activity (`balances?view=activity`, up to 10 pages of 30 entries),
  current portfolio snapshot (`balances?view=portfolio-summary`) and withdrawal
  request history (`withdrawals`, latest 100).
- Offers **Last 30 days**, **Last 90 days** and **All activity** windows.
- Shows a per-asset balance summary (opening, net change, closing), a current
  portfolio table (total/reserved/available units, reference price and estimate),
  withdrawal status records for the selected period, and chronological posted
  transaction details.
- Downloads a branded InveMon PDF or CSV. The layout uses a familiar investment
  statement structure but does not copy another firm's identity or imply a
  brokerage relationship. Portfolio valuation is point-in-time, not historical
  period-end value; unsupported prices remain unavailable, not zero.

Accuracy rules: ledger activity pages load newest-first, so every entry in a
recent window is present. If truncated history makes an opening balance
unprovable, the on-screen note and PDF say so rather than presenting a guess.
Withdrawal records are limited to the latest 100. Their current statuses are
operator/system records and do not independently prove an external transfer,
receipt, return, custody or settlement.

The report is not a brokerage statement, trade confirmation, settlement record,
custody proof or tax document.

## Admin activity generator

Where: **Administration → Customers → select customer → Activity generator**. Requires Admin/Super Admin with the `customers` permission, a
verified email and an MFA-verified session, plus the server flag below.

Controls: cadence (daily/weekly/monthly), 1–5 entries per period, start/end
dates, deterministic seed, a 10–500 character reason and a unique evidence
reference. Maximum 750 entries per batch and ten years of history.

Behaviour:
- Server-side validation mirrors the UI and rejects future dates, reversed
  ranges, unsupported cadences, out-of-range counts and oversized batches.
- Each entry is a **balanced double-entry journal** posted through `ledger_post`
  between the customer's `USD` liability account and a per-asset generation
  clearing account. No balance row is edited directly.
- Journals are backdated to their occurrence time by a statement-scoped marker
  consumed by a `BEFORE INSERT` trigger on `ledger_journals`; ledger rows remain
  otherwise immutable.
- Monthly cadence anchors on calendar period ends (e.g. Jan 31 → Feb 28 →
  Mar 31), matching the original behaviour.
- Generated entries appear in customer activity under the merchant name
  with a description stating they are not deposits, payments, trades or
  independently confirmed transactions.
- Staff accounts and the acting administrator cannot be targets. Current
  password confirmation and explicit acknowledgement are required.
- A retry with the same request ID and identical payload returns the original
  journals; changed payloads are rejected. Evidence references are unique.
- Generating and viewing batches are audited in `security_events`, and
  immutable `admin_activity_generations` / `admin_activity_generator_entries` rows
  record what was posted.

## Activation

Migration `051_admin_activity_generator.sql` installs the tables, trigger and
`admin_activity_generate` function. The generator stays disabled until
the server-only flag is set:

```
ADMIN_ACTIVITY_GENERATOR_ENABLED=true
```

Never use a `VITE_` prefixed variable. The PDF statement needs no flag — it only
reads the customer's own recorded data.

## Validation

- `npm run test:activity-generator` — permissions, flag gate, origin, password, dates,
  cadence limits, balanced journals, idempotent retries, generated labelling,
  immutability, target restrictions and monthly anchoring.
- `npm run test:math` covers `tests/statement-summary.test.ts` for the statement
  opening/closing arithmetic and truncation flag.
- `npm run test:migrations` reapplies every migration twice and checks the
  schema contract now includes the three new tables.
