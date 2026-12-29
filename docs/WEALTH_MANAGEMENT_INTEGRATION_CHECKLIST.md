# Managed wealth product: provider and requirements checklist

**Purpose:** define what must be decided before adding managed portfolios, rebalancing, or real investment execution to InveMon. This is a product/engineering checklist, not legal, investment, tax, or compliance advice.

## Current decision state

- **First delivery:** non-advisory planning tools (goals, recorded holdings, scenarios, and educational allocation views), with no personalized recommendations, managed orders, or automatic rebalancing.
- **Longer-term direction:** build advisory, custody, and execution capabilities in-house; no external adviser/custodian/execution partner is currently selected. This is a product goal, not evidence of registration, authorization, custody readiness, or execution capability.
- Asset scope: multi-asset is desired long term, but exact supported instruments/networks are not specified.
- Who will set investment mandates and authorize rebalancing: **not decided**.
- Custom token: contract/network is not finalized or approved. Do not list it as investable, price it as supported, or enable deposits/withdrawals based on a draft contract.

No adviser service, custody, provider integration, personalized investment recommendation, managed order, balance change, or production configuration is included in this planning document.

## Why provider and authority decisions come first

The current product has recorded account balances, goals, indicative portfolio valuations, and limited internal crypto workflows. Internal crypto orders use configured pairs and available business inventory; they do not establish independent custody, support securities execution, or provide discretionary portfolio management. Current portfolio reference prices are not executable quotes. Withdrawal records and manual payout attestations are not verified external transfers.

Managed investing therefore requires an explicitly selected operating model and authorized parties. Do not infer that an existing price source, payment provider, internal trading workflow, or wallet integration can custody assets, execute securities, manage client portfolios, or provide investment advice.

## Gate 1 — Business, adviser, and customer authority

Decide and obtain qualified review for:

- Countries/states and customer types to be served; eligibility and excluded jurisdictions.
- The registered/licensed advisory business (or equivalent authorized entity), responsible personnel, and the accountable fiduciary/compliance owner.
- Whether the adviser has discretion to place trades, or customers must review and approve every proposal/order.
- Customer mandate and consent lifecycle: scope, effective date, version, renewal, suspension, revocation, and what happens to open orders and existing holdings after revocation.
- Required identity, sanctions/eligibility, suitability/appropriateness, source-of-funds, tax residency, and risk disclosures, determined with qualified professionals.
- Whether any asset or strategy is excluded by default, and how conflicts, concentration, liquidity, and illiquid assets are handled.
- Complaint, error correction, account closure, transfer-out, death/incapacity, and service outage procedures.

**Gate:** no personalized investment recommendation or discretionary real-money action until the accountable regulated adviser and counsel approve the service, jurisdictions, customer permissions, disclosures, and operational controls.

## Gate 2 — In-house responsibilities and documented capabilities

Because the long-term direction is to build the adviser, custody, and execution capabilities in-house, identify the responsible legal entity, accountable leaders, authorized personnel, systems, controls, and independent reviewers for each responsibility. In-house delivery does not itself establish regulatory authority, safe custody, market access, or execution capability. If any outside infrastructure or service is later used, verify its contracted capabilities rather than assuming them.

| Responsibility | In-house capability and evidence to establish before integration |
|---|---|
| Investment advice / model portfolio | Contracted role, permitted service/jurisdictions, model ownership, suitability and mandate inputs, rebalance policy, disclosures, conflicts, audit exports, and service-level/support process. |
| Custody / account control | Legal account structure and beneficial ownership, segregation, asset/network coverage, deposits and withdrawals, key control, statements, corporate actions, insolvency treatment, reconciliation files, and recovery procedures. |
| Order/execution | Supported instruments and order types, venues, quote/limit rules, idempotency, order lifecycle/webhooks, partial fills, cancels/replaces, fees, rejects, outages, and post-trade records. |
| Pricing / market data | Instrument identifiers, source, timestamp/freshness, stale/market-closed behavior, corporate actions, FX conversion rules, licensing/display rights, and whether values are indicative or executable. |
| Identity / suitability (if outsourced) | Authoritative source, data minimization, consent, retention/deletion, review evidence, API security, and a documented fallback when the service is unavailable. |

For every in-house capability, record the accountable legal entity and person, relevant approvals, supported jurisdictions/assets, system boundaries, security review, independent control owner, incident/escalation route, and evidence needed to prove each state (for example accepted order, actual fill, custody, and settlement). Keep any service credentials in a server-side secret manager; never place them in browser code, source control, or chat.

**Gate:** document and independently validate the capability matrix before implementing or relying on an in-house advisory, custody, or execution service. A successful API response, ledger entry, or internally operated system alone does not establish legal authority, custody, or settlement.

## Gate 3 — Asset and instrument allowlist

Define each supported asset precisely; do not use ticker text alone as an identity.

For securities: instrument identifier (such as provider-issued ID/ISIN where applicable), exchange/venue, currency, trading hours, fractional-share rules, corporate actions, and settlement convention.

For crypto: chain/network identifier, token standard, contract or mint address, symbol/name, decimals, address and memo/tag rules, confirmations/finality, fee asset, supported transfer paths, and custody account mapping. Verify token transferability and contract behavior independently. A token contract whose transfers revert is not a withdrawable or transferable asset. A custom token requires security review, supply/administration policy, independent contract audit, testnet and mainnet verification, reliable indexing/pricing policy, and a clear statement of issuer/custody risks before offering it.

For all instruments: lot/precision rules, minimum/maximum order and holding size, liquidity and concentration limits, stale-price behavior, valuation method, restrictions, and supported account type. Maintain an explicit server-side allowlist and separate **listed**, **priced**, **held**, **custodied**, **tradable**, and **withdrawable** statuses. One status must never imply another.

**Gate:** each production instrument must be mapped to an authoritative provider instrument and custody record; test fixtures and a market-data listing are not evidence of live execution or reserves.

## Gate 4 — Portfolio and rebalancing policy

For every managed model or mandate, decide:

- Target weights, permitted ranges, rebalance thresholds/cadence, drift measurement, cash treatment, and handling for unavailable/stale prices.
- How deposits, withdrawals, fees, taxes, dividends, interest, corporate actions, minimum order sizes, fractional fills, and rounding affect allocations.
- Whether rebalancing is customer-confirmed or discretionary under an approved mandate; require durable consent and show a clear preview before execution when customer approval is required.
- Portfolio-level controls: asset/instrument allowlist, maximum concentration, minimum cash, turnover limits, order throttling, restricted assets, and stop/kill switches.
- Allocation methodology, assumptions, and limitations presented to customers. Do not imply guaranteed returns or risk reduction.

Do not infer current risk tolerance solely from the existing onboarding risk questionnaire; confirm its purpose, age, data lineage, sufficiency, and regulatory review before using it for suitability or managed-account decisions.

## Gate 5 — Ledger, custody, and order architecture

Before production transactions, design and review:

- The legal and technical source of truth for customer positions and cash (custodian/provider versus InveMon ledger), plus a routine to reconcile both directions.
- Separate states for proposal, customer authorization, order accepted, partially filled, filled, canceled, rejected, settlement pending, settled, transfer pending, and reconciled. Provider acknowledgement is not fill/settlement proof.
- Idempotent order submission and callback handling, durable external IDs, replay/out-of-order protection, timeouts/unknown outcomes, and a rule to query/reconcile before retrying. Never resend an uncertain order blindly.
- Double-entry ledger postings for actual fills, fees, settlement, dividends, corporate actions, transfers, reversals, and corrections. Preserve posted-ledger immutability; corrections are new linked events.
- Explicit asset/network precision and currency conversions. No floating-point or silent conversion of distinct assets/networks.
- Separate spendable, reserved, pending, and locked amounts. Pending referral/sign-up credits stay reserved until Super Admin release; released USD is available only to supported, eligible execution paths.
- A clean boundary between reference pricing, executable provider quotes, order fills, and custody evidence. Never use portfolio valuation to authorize an order or withdrawal.
- No stock/equity execution claim until a provider integration exists and is validated; current internal crypto inventory is not a substitute for an external brokerage/custodian.

## Gate 6 — Operational, security, and customer controls

Specify and review:

- Roles and separation of duties for mandate changes, portfolio changes, order approval, payout access, and reconciliation; maker/checker controls for sensitive actions.
- MFA, session revocation, least-privilege service credentials, key rotation/recovery, encryption, audit retention, privacy/access/deletion requirements, and incident response.
- Funding/withdrawal limits, cooling-off periods, destination verification, fees, customer disclosures, liquidity and reserve checks, and handling of failed/returned transfers.
- Daily independent reconciliation of customer books, provider statements, custody positions, cash, and unsettled trades; exception ownership, escalation deadlines, alerts, and evidence retention.
- Backup/restore drills and recovery for provider outages, duplicate callbacks, stuck orders, data corruption, staff unavailability, or a suspected key compromise.
- Clear customer-facing distinctions among estimated value, available cash, reserved funds, submitted orders, completed trades, and independently reconciled custody.

## Suggested delivery sequence

1. **Planning tools first:** build a non-advisory experience for goals, recorded holdings, customer-entered assets, clearly labeled educational scenarios, and allocation visualizations. Show data sources, missing information, and limitations. No personalized recommendation, model selection presented as suitable, trade proposal, order submission, balance mutation, or automatic rebalancing.
2. **Define the in-house operating model:** identify the legal entity, accountable leaders, qualified/authorized people, intended jurisdictions, customer authority/consent, and required independent legal/compliance/security review. Do not represent the planning tools as a regulated adviser service.
3. **Specify in-house capabilities:** complete the custody, execution, pricing, reconciliation, funding, withdrawal, and account-servicing designs, with documented ownership and independent verification. Define exact assets and networks; the custom token remains excluded until contract and transferability review.
4. **Isolated test environment:** build the internal interfaces behind disabled server-side feature flags and test identity, idempotency, order lifecycle, callbacks, partial fills, rejects, cancels, reconciliation, recovery, and concurrency using test accounts/assets only.
5. **Independent readiness review:** obtain legal/compliance, security, accounting, custody, and operational sign-off; exercise backup/restore, incident response, statement accuracy, liquidity controls, and reconciliation.
6. **Controlled pilot:** only after explicit authorization, with bounded eligible accounts/instruments, low limits, active human monitoring, rollback/kill procedures, and daily reconciliation.
7. **Expansion:** add further asset classes, strategies, or capability only through separate evidence and release gates.

## Open decisions to resolve before provider-specific implementation

- What legal entity will provide the in-house advisory, custody, and execution services, and who is accountable for compliance and each operational function?
- What qualifications, registrations/approvals, and independent reviews are required for that in-house operating model in each intended jurisdiction?
- Is any future rebalancing customer-approved or discretionary under an approved mandate?
- Which exact instruments and networks are in scope? Is the custom token intended as a managed investment, an internal ledger asset, a withdrawal-only asset, or none of these?
- What are the initial limits, fees, minimums, target models, cash policy, and exception/reconciliation standards?
- What production readiness evidence, independent reviewers, and approval authority are required before enabling real transactions?

Until those questions are answered and the gates are approved, keep this as planning work only. Do not turn on real balance adjustments, managed execution, or new withdrawal capabilities based on this checklist.
