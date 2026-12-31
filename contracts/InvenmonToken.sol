// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts@5.0.2/token/ERC20/ERC20.sol";

/// @title Invenmon Token
/// @notice Fixed-supply, transferable INVM token. This contract does not promise
///         a USD peg, provide redemption, or control Invenmon website balances.
contract InvenmonToken is ERC20 {
    uint256 public constant INITIAL_SUPPLY = 1_000_000_000 * 10 ** 18;

    /// @param initialHolder Public treasury address that receives the entire supply.
    constructor(address initialHolder) ERC20("Invenmon", "INVM") {
        require(initialHolder != address(0), "Invalid initial holder");
        _mint(initialHolder, INITIAL_SUPPLY);
    }
}
