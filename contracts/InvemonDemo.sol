// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "@openzeppelin/contracts@5.2.0/token/ERC20/ERC20.sol";

/// BSC testnet exercise only. Not a stablecoin. No redemption or monetary value.
contract InvemonDemo is ERC20 {
    address public immutable operator;
    mapping(bytes16 => bool) public paid;
    event DemoPayout(bytes16 indexed requestId, address indexed recipient, uint256 units);

    constructor() ERC20("Invemon USD Demo", "iUSD-DEMO") {
        require(block.chainid == 97, "BSC testnet only");
        operator = msg.sender;
        _mint(msg.sender, 1_000_000_000 * 10 ** 6);
    }

    function decimals() public pure override returns (uint8) { return 6; }

    function payout(bytes16 requestId, address recipient, uint256 units) external {
        require(block.chainid == 97 && msg.sender == operator, "Test operator only");
        require(requestId != bytes16(0) && !paid[requestId], "Invalid or used request");
        require(units > 0 && recipient != operator && recipient != address(this), "Invalid payout");
        paid[requestId] = true;
        _transfer(operator, recipient, units);
        emit DemoPayout(requestId, recipient, units);
    }
}
