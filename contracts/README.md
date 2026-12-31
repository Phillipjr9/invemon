# Invenmon Token (INVM)

`InvenmonToken.sol` is a fixed-supply ERC-20 intended to be deployed by the project owner using Remix and MetaMask. It creates 1,000,000,000 INVM (18 decimals) and assigns the full supply to the `initialHolder` address passed to the constructor. It has no post-deployment minting, owner, pause, or transfer restriction.

## Remix deployment

1. Open Remix at `https://remix.ethereum.org` and create/import `InvenmonToken.sol`.
2. Compile with Solidity 0.8.20 or a compatible later compiler; the source pins OpenZeppelin Contracts 5.0.2 in its import.
3. In Deploy & Run Transactions, select Injected Provider - MetaMask and verify the selected network. Only choose Ethereum Mainnet after reviewing the source and testing on a test network.
4. Enter the public treasury address as `initialHolder`. The connected MetaMask account pays gas; it is not automatically the token holder unless it is also entered as `initialHolder`.
5. Review and confirm the transaction in MetaMask. After confirmation, save the generated contract address separately from the treasury wallet address and verify the source on a block explorer.

Never put a private key or seed phrase in source code, Remix input, the website, or chat. Deployment does not connect INVM to website balances, establish USD backing, or enable automated withdrawals. The current app's withdrawal flow is manual-review only.
