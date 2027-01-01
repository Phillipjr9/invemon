# iUSD-DEMO withdrawal rehearsal

Practice only: no reserves, dollar peg, redemption, market price or real payment.
The existing withdrawal ledger treats IUSD-DEMO:BSC-TESTNET as a separate
six-decimal asset. No USD or investment balance can be converted by this flow.
Never copy production users, addresses or credentials into the exercise.

## Local verification (Node 22, no wallet or RPC required)

From the repository root:

```sh
npm ci
npm run test:withdrawals
deps=$(mktemp -d)
npm install --prefix "$deps" solc@0.8.28 @openzeppelin/contracts@5.2.0 ganache@7.9.2
NODE_PATH="$deps/node_modules" node contracts/test-local.mjs
```

The contract test uses local chains with IDs 56 and 97. The database test uses
PGlite and mocked receipts. Neither test demonstrates a live transfer.

## Isolated testnet setup

1. Use a fresh test-only operator wallet. Select BSC Testnet, network ID 97
   (0x61), with test tBNB for network fees. Check the
   [BNB Chain network settings](https://docs.bnbchain.org/bnb-smart-chain/developers/wallet-configuration/).
   Never enter a wallet recovery phrase or private key in Invemon or Remix.
2. In [Remix](https://remix.ethereum.org/), copy the entire
   [contract](../contracts/InvemonDemo.sol). Compile with Solidity 0.8.28,
   Shanghai EVM. Connect the browser wallet, confirm chain 97, select
   InvemonDemo and deploy with zero value. The normal Remix VM is not chain 97.
3. Check the contract address, operator(), symbol() and decimals() independently.
   The fixed supply of one billion demo tokens belongs to the deployment wallet.
   Wallet display may require a manual import using that contract on chain 97.
4. Use an isolated staging database and non-delivering test email configuration.
   Apply the repository migrations. Follow [manual payout controls](MANUAL_WITHDRAWAL_PAYOUTS.md)
   and the existing withdrawal, MFA, encryption and policy setup. Set server-only
   IUSD_DEMO_CONTRACT and IUSD_DEMO_OPERATOR to the two public addresses, then
   IUSD_DEMO_ENABLED=true. Keep the same deployment throughout the exercise.
   Existing WITHDRAWALS_ENABLED and MANUAL_WITHDRAWAL_PAYOUTS_ENABLED flags
   are also required and affect other assets. Never enable these just for a
   demo on a shared or production installation.
5. In one staging SQL session run
   `SET invemon.demo_user = 'REPLACE-WITH-TEST-USER-UUID';` then run
   [seed-demo.sql](../contracts/seed-demo.sql). This grants 100 practice units
   once for that user. It does not touch the blockchain or authorize a payout.

## Rehearse one transfer

1. Save a test wallet as IUSD-DEMO:BSC-TESTNET on Withdrawals. Use a different
   wallet from the operator. Request 1.25 units. Expect 98.75 available and
   1.25 reserved. The request ID, amount and recipient will be public on-chain.
2. As Super Admin, approve, then prepare the payout. Compare the destination
   and contract independently. Check paid(requestId) in Remix. Only if false
   and no transaction is pending, call payout with the displayed bytes16 ID,
   recipient and 1250000 atomic units. Do not use transfer: it lacks the ID.
   Check your wallet prompt before signing. The contract trusts the operator;
   off-chain approvals do not constrain an operator acting outside Invemon.
3. Wait for 12 confirmations and submit the hash with the matching custody
   account. The server checks the [BSC testnet RPC](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/),
   block hash, receipt, operator, token and both events before recording a debit.
   This trusts one RPC and the configured deployment. A rejected or unavailable
   lookup is not proof of failure. Investigate and retry the same hash, not
   another payout. Never release a hold while a transaction is uncertain.
4. Check the customer's history link, destination balance and released reserve.
   Any later completion attestation is separate from receipt verification.
   Reconcile outstanding requests before disabling the demo. Keep the demo
   database isolated; do not reuse its balances or keys in production.
