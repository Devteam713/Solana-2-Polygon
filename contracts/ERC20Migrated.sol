// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts-upgradeable/token/ERC20/ERC20Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/token/ERC20/extensions/ERC20BurnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/security/PausableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

contract ERC20MigratedUpgradeable is
    ERC20Upgradeable,
    ERC20BurnableUpgradeable,
    PausableUpgradeable,
    OwnableUpgradeable,
    UUPSUpgradeable
{
    address public bridgeOperator;

    event BridgeOperatorUpdated(address indexed oldOperator, address indexed newOperator);

    function initialize(
        string memory name_,
        string memory symbol_,
        address initialBridgeOperator
    ) public initializer {
        __ERC20_init(name_, symbol_);
        __Ownable_init();
        __Pausable_init();
        __UUPSUpgradeable_init();
        require(initialBridgeOperator != address(0), "Invalid bridge operator");
        bridgeOperator = initialBridgeOperator;
    }

    modifier onlyBridge() {
        require(msg.sender == bridgeOperator, "Not bridge operator");
        _;
    }

    function setBridgeOperator(address newOperator) external onlyOwner {
        require(newOperator != address(0), "Invalid operator");
        emit BridgeOperatorUpdated(bridgeOperator, newOperator);
        bridgeOperator = newOperator;
    }

    function mint(address to, uint256 amount) external onlyBridge whenNotPaused {
        _mint(to, amount);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function _authorizeUpgrade(address newImplementation) internal override onlyOwner {}

    function _beforeTokenTransfer(
        address from,
        address to,
        uint256 amount
    ) internal override {
        super._beforeTokenTransfer(from, to, amount);
        require(!paused(), "Token paused");
    }
}
