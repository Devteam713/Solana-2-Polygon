// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title ERC20Migrated
 * @notice ERC-20 token representing migrated SPL tokens on Polygon.
 *         - Supports EIP-2612 (permit) for gasless approvals.
 *         - Uses AccessControl for bridge/operator management.
 *         - Mintable (BRIDGE_ROLE only, hard supply cap), burnable, pausable.
 *         - Decimals are configurable at deployment to match the SPL source
 *           token (6 for the current migration source).
 */
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/security/Pausable.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

contract ERC20Migrated is ERC20Permit, ERC20Burnable, Pausable, AccessControl {
    bytes32 public constant BRIDGE_ROLE = keccak256("BRIDGE_ROLE");
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");

    /// @notice Immutable maximum total supply, in base units.
    uint256 public immutable supplyCap;

    uint8 private immutable _decimals;

    /**
     * @param name_ token name
     * @param symbol_ token symbol
     * @param admin address that will hold ADMIN_ROLE
     * @param bridgeOperator address that will hold BRIDGE_ROLE (mint authority)
     * @param supplyCap_ maximum total supply in base units (must be > 0)
     * @param decimals_ token decimals; must match the SPL source token
     */
    constructor(
        string memory name_,
        string memory symbol_,
        address admin,
        address bridgeOperator,
        uint256 supplyCap_,
        uint8 decimals_
    ) ERC20(name_, symbol_) ERC20Permit(name_) {
        require(admin != address(0), "Invalid admin");
        require(bridgeOperator != address(0), "Invalid bridge operator");
        require(supplyCap_ > 0, "Supply cap must be > 0");

        supplyCap = supplyCap_;
        _decimals = decimals_;

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ADMIN_ROLE, admin);
        _grantRole(BRIDGE_ROLE, bridgeOperator);
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    /// @notice Bridge can mint tokens during migration, up to the supply cap.
    function mint(address to, uint256 amount) external onlyRole(BRIDGE_ROLE) whenNotPaused {
        require(totalSupply() + amount <= supplyCap, "Supply cap exceeded");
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
