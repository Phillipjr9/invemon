# Internal crypto execution: implementation contract

## Product requirement

Every cryptocurrency in the customer-facing crypto directory is selectable in Buy and Swap. The directory is a discovery/catalog source, not proof that an asset can currently be priced, custodied, or filled. The UI must distinguish a listed asset from a trade that can be quoted and filled.

## Execution model

Trades are executed on the platform ledger, not sent to an external venue or blockchain. Current customer liquidity is an explicitly placed fixed-quantity offer, matched only when the offered asset quantity exactly equals the requested target quantity and the offer’s minimum receive is satisfied. This is not a general price-time-priority order book and does not support partial fills. If no eligible offer matches, the business treasury may backstop only when the corresponding asset inventory is actually available and reserved atomically. If neither source can fill the requested amount, the quote must clearly show the fillable quantity or reject the request; never create a ledger credit without an offsetting customer/treasury debit.

## Price and quote requirements

- Twelve Data and CoinPaprika values are reference market data only. They are not fills or proof of liquidity.
- Quotes must identify the reference source and timestamp, apply explicit platform fee/spread rules, have a short expiry, and include exact source debit, fee, and target credit.
- Reject stale, missing, malformed, or unsupported reference prices; do not fall back to a fabricated rate.
- Enforce source available balance, order size bounds, target precision, treasury inventory, and risk limits inside one database transaction at acceptance.

## Persistence and audit requirements

- Preserve append-only ledger journals and immutable order/quote/fill evidence.
- Record maker/taker counterparties, asset amounts, price, fees, quote expiry, and settlement journal for each match.
- Reserve customer source funds and treasury inventory before accepting a fill; release only on a definite cancel/expiry outcome. Unknown execution state must remain held for reconciliation.
- Use idempotent quote acceptance and deterministic locking to prevent double fills and negative inventory.
- Do not treat an asset-directory entry as liquidity or a blockchain network. New directory assets use deterministic internal accounting identities and 18-decimal ledger precision; these identities do not claim network support or external custody.

## Work started

`server/internal-market-pricing.mjs` contains integer-only reference-quote arithmetic with freshness validation, source/target precision handling, fee rounding, and total debit calculation. `server/internal-crypto-assets.mjs` resolves directory entries by unique CoinPaprika ID; active/inactive provider status is retained as metadata but does not hide a listed asset from the selectors. A newly selected directory coin is assigned a deterministic `CP:<ID>` internal ledger code at 18 decimal places; existing registered network-specific codes and their configured precision are preserved. The `CP:` code is an internal accounting identity only: it does not imply a supported blockchain, custody address, deposit route, withdrawal route, or transferable token.

`POST /api/orders` accepts active directory assets using CoinPaprika IDs and stores reference evidence. Migration 059 adds atomic treasury-backed settlement; migration 060 adds explicit customer offers and customer-first matching. Customer offers reserve the exact offered balance; orders settle only when an eligible offer or sufficient funded treasury custody exists. Neither directory membership nor a market price creates liquidity. Automated tests cover customer-offer matching, treasury fallback, and idempotent settlement. Execution remains behind `INTERNAL_MARKET_TRADING_ENABLED=true` and the incident pause control.

The Buy/Swap asset selector is now populated from the active directory, while the customer-facing name/symbol is separated from the provider-based internal ledger code. Inactive directory entries and assets without fresh reference prices remain unquotable. `CP:` balances must be described as internal ledger units, never as on-chain holdings.

## Existing implementation gap

`server/routes/inventory-trading.mjs` quotes only `dealer_pairs`; these are manually enabled source/target routes with configured rate and business inventory. This does not satisfy the product requirement.

`server/routes/orders.mjs` already has a durable order/fill/settlement framework, but intentionally returns 503 for quotes and acceptance. `server/execution-adapters.mjs` has no live adapter. Existing settlement accepts independently verified external execution fills; it is not an internal order matcher.

The market directory is served by CoinPaprika in `src/services/crypto.ts`. Twelve Data market quotes are limited to the allowlisted symbols in `server/market-instruments.mjs`; neither reference feed supplies execution liquidity.

## Safe implementation sequence

1. Define and expose the supported asset registry separately from the full discovery directory; wire the trade form to the full directory while presenting per-asset quote/fill availability clearly.
2. Add internal customer limit orders and a price-time matcher with atomic reservations and ledger settlement.
3. Add treasury market-making as a backstop using one inventory account per enabled ledger asset, reference prices with explicit fee/spread policy, treasury risk limits, and auditable inventory funding/reconciliation.
4. Enable only after schema, invariant, concurrency, stale-price, partial-fill, cancellation, and replay tests pass against a production-like database. Keep execution disabled until treasury accounts and operational controls are configured.

## Non-goals

- Do not create fictitious market liquidity or arbitrary rates.
- Do not imply that all assets in the discovery directory are immediately fillable.
- Do not claim blockchain transfer or external custody from an internal ledger journal.
- Do not activate real-money execution merely by setting a UI or environment flag.
