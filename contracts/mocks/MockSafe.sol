// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/// @notice Test-only stand-in for a Gnosis Safe owner/threshold registry.
/// Never deploy this outside local tests.
contract MockSafe {
    mapping(address => bool) private _owners;
    uint256 private _threshold;

    constructor(address[] memory owners, uint256 threshold) {
        require(threshold > 0 && threshold <= owners.length, "Bad threshold");
        for (uint256 i = 0; i < owners.length; i++) {
            _owners[owners[i]] = true;
        }
        _threshold = threshold;
    }

    function isOwner(address owner) external view returns (bool) {
        return _owners[owner];
    }

    function getThreshold() external view returns (uint256) {
        return _threshold;
    }

    /// @notice Test helper: execute a call as the Safe (e.g. grantRole).
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "MockSafe exec failed");
        return ret;
    }
}
