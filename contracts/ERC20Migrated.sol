// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title ERC20Migrated
 * @notice ERC-20 token representing migrated SPL tokens on Polygon.
 *         - Supports EIP-2612 (permit) for gasless approvals.
 *         - Uses AccessControl for bridge/operator management.
 *         - Mintable, burnable, pausable for migration control.
 */

import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/security/Pausable.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

contract ERC20Migrated is ERC20Permit, ERC20Burnable, Pausable, AccessControl {
    bytes32 public constant BRIDGE_ROLE = keccak256("BRIDGE_ROLE");
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");

    /**
     * @param name_ token name
     * @param symbol_ token symbol
     * @param admin address that will hold ADMIN_ROLE
     * @param bridgeOperator address that will hold BRIDGE_ROLE (mint authority)
     */
    constructor(
        string memory name_,
        string memory symbol_,
        address admin,
        address bridgeOperator
    ) ERC20(name_, symbol_) ERC20Permit(name_) {
        require(admin != address(0), "Invalid admin");
        require(bridgeOperator != address(0), "Invalid bridge operator");

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ADMIN_ROLE, admin);
        _grantRole(BRIDGE_ROLE, bridgeOperator);
    }

    /// @notice Bridge can mint tokens during migration.
    function mint(address to, uint256 amount) external onlyRole(BRIDGE_ROLE) whenNotPaused {
        _mint(to, amount);
    }

    /// @notice Admin can pause all transfers.
    function pause() external onlyRole(ADMIN_ROLE) {
        _pause();
    }

    /// @notice Admin can resume transfers.
    function unpause() external onlyRole(ADMIN_ROLE) {
        _unpause();
    }

    /// @dev Enforces pause on transfers.
    function _beforeTokenTransfer(
        address from,
        address to,
        uint256 amount
    ) internal override {
        super._beforeTokenTransfer(from, to, amount);
        require(!paused(), "Token paused");
    }
}
