# Customer portfolio workspace

The signed-in Portfolio tab now distinguishes actual, owner-scoped ledger holdings from administrative investment-plan metadata and indicative market estimates. There is no fabricated holding, performance curve, return or cost basis. No schema migration is needed.

## Data and valuation

`GET /api/balances?view=portfolio-summary` requires a valid session and uses that session's user ID. Query-string account IDs are ignored. Portfolio refresh is rate-limited to 30 requests per user/source address per 15-minute window. It reads customer-liability balances only; custody/business accounts and internal posting evidence are not returned. Database failures return an error, not an empty account.

The snapshot includes exact atomic-unit strings, precision, reserved and unreserved units, asset/network code, valuation method, per-price timestamp, ledger snapshot timestamp, supported subtotal, full total (nullable) and unvalued assets. Holding quantities and value aggregation use BigInt, not floating-point quantity conversion. Indicative USD values use eight decimal places; dollar display rounds to cents. Portfolio values include reserved quantities. Unreserved quantities do not constitute trade/withdrawal permission.

Recorded `USD` / `USD:BANK` balances with two decimal places use USD face value. Supported explicit network codes map to fixed CoinPaprika ticker IDs: BTC:BITCOIN; ETH:ETHEREUM/BASE/ARBITRUM; SOL:SOLANA; XRP:XRP; USDC:ETHEREUM/BASE/POLYGON; USDT:ETHEREUM/TRON. An identical symbol on an unknown network is not automatically priced. Stablecoins use their market price, never an assumed $1 peg.

Only held, nonzero, allowlisted assets trigger server-side market requests. Requests are deduplicated by ticker, shared in-flight and cached up to 60 seconds in the function instance. Each request has a 5-second timeout, fixed HTTPS destination and no redirects. The upstream does not receive customer identifiers, quantities or credentials. Provider failure, invalid/mismatched responses, prices older than 15 minutes, timestamps more than one minute in the future, nonpositive/nonfinite prices and prices below supported reference precision produce an unavailable price. A cached price is not used beyond its freshness limit.

A nonzero unvalued holding makes **totalValueUnits null**. The supported subtotal is explicitly partial. Zero balances can be valued at zero without requesting a price. Allocation uses positive supported estimates only, and is labeled partial when any holding lacks valuation. Negative balances suppress allocation pending review. Percentages are rounded down to two decimal places and may not add to exactly 100%. Reference prices are not executable internal quotes, guaranteed proceeds, proof of custody or cash availability.

## Customer interface

- Portfolio summary: estimated total (or unavailable), supported subtotal and explicit gain/loss unavailability.
- Holdings: search by name/asset/network, sort by estimated value or name, zero-balance filter, exact quantity/hold breakdown and per-holding detail.
- Allocation bars: snapshot allocation among supported assets; no historical-performance simulation.
- Downloadable JSON snapshot: raw unit strings and price timestamps with explicit point-in-time/non-tax-statement notice. Export is disabled while balances are hidden, loading or failed.
- Existing balance-privacy setting masks amounts/details and suppresses allocation. Asset identities and record counts remain visible.
- Existing investment-plan records and recent posted ledger activity remain separately labeled. Metadata never allocates ledger funds.
- Refresh reloads the snapshot and recent activity. Settling an internal trade triggers refresh. The existing internal trading component and its policies/MFA/password/inventory checks are unchanged.
- Full snapshot loading failure clears old totals instead of leaving stale numbers visible. An empty recorded account is distinct from missing data or failure.

## Validation and rollout

`tests/portfolio.test.mjs` covers owner isolation, huge exact quantities, reserved holdings, supported arithmetic, unsupported networks, stablecoin depegging, caching, bad/stale/future/provider failures, partial totals and read-only/session enforcement. `scripts/verify-portfolio.mjs` covers the interface with mocked HTTP, including exact display, partial/complete/error/empty states, export, privacy and 320–1440px light/dark layouts. Existing customer browser coverage was updated for the upgraded holdings table rather than preserving obsolete layout selectors.

The provider cannot be reached from this sandbox's outbound network allowlist. Tests therefore mock market HTTP responses and do not establish current live provider availability. On production provider failure, the intended behavior is still to show exact recorded holdings and unavailable estimates. No customer balance changes, quotes, trades, financial operations or email sends are needed to deploy or verify this read-only feature.
