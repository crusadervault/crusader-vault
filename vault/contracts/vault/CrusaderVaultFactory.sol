// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
// Based on Hashfort v3.1 (MIT).

import {IMLDSA65Verifier, ISLHDSA128sVerifier} from "./CrusaderVault.sol";
import {CrusaderVault} from "./CrusaderVault.sol";

/// @title CrusaderVaultFactory: Crusader vaults (core plus inheritance), keyed by ML-DSA-65 (primary) and SLH-DSA-SHA2-128s (recovery).
/// @notice One transaction stores the primary key's verification data (two data contracts at addresses derived from
///         their contents) and deploys the vault at an address fixed by its starting configuration. Each vault is a
///         minimal proxy (EIP-1167) of one immutable implementation; there is no admin and no upgrade.
contract CrusaderVaultFactory {
    address public immutable implementation;

    event VaultCreated(address indexed vault, address indexed owner, bytes32 pkHash, bytes32 recoveryKey);
    event KeyDataStored(address indexed data, uint256 length);

    constructor(IMLDSA65Verifier mldsa, ISLHDSA128sVerifier slhdsa) {
        implementation = address(new CrusaderVault(mldsa, slhdsa));
    }

    /// @notice Store bytes as contract code (a STOP byte, then the data) at an address derived from the data.
    ///         Storing the same data twice returns the existing address.
    function storeData(bytes calldata data) public returns (address a) {
        bytes memory init = abi.encodePacked(hex"61", uint16(data.length + 1), hex"80600a3d393df300", data);
        bytes32 salt = keccak256(data);
        a = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, keccak256(init))))));
        if (a.code.length != 0) return a;
        assembly ("memory-safe") {
            a := create2(0, add(init, 32), mload(init), salt)
        }
        require(a != address(0), "store");
        emit KeyDataStored(a, data.length);
    }

    function dataAddress(bytes calldata data) external view returns (address) {
        bytes memory init = abi.encodePacked(hex"61", uint16(data.length + 1), hex"80600a3d393df300", data);
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), keccak256(data), keccak256(init))))));
    }

    /// @notice Store the primary key's data (A and B from sdk/mldsa65.mjs) and create the vault, in one transaction.
    function createWithKey(address owner, bytes calldata a, bytes calldata b, bytes32 pkHash, bytes32 recoveryKey, uint256 ethLimit, bytes32 salt)
        external
        returns (address vault)
    {
        CrusaderVault.PrimaryKey memory key = CrusaderVault.PrimaryKey(storeData(a), storeData(b), pkHash);
        return _create(owner, key, recoveryKey, ethLimit, salt);
    }

    function create(address owner, CrusaderVault.PrimaryKey calldata key, bytes32 recoveryKey, uint256 ethLimit, bytes32 salt)
        external
        returns (address vault)
    {
        return _create(owner, key, recoveryKey, ethLimit, salt);
    }

    function predict(address owner, bytes32 pkHash, bytes32 recoveryKey, uint256 ethLimit, bytes32 salt) external view returns (address) {
        return _predict(_salt(owner, pkHash, recoveryKey, ethLimit, salt));
    }

    function _create(address owner, CrusaderVault.PrimaryKey memory key, bytes32 recoveryKey, uint256 ethLimit, bytes32 salt)
        private
        returns (address vault)
    {
        bytes32 s = _salt(owner, key.pkHash, recoveryKey, ethLimit, salt);
        vault = _predict(s);
        if (vault.code.length != 0) return vault;
        bytes memory code = _initCode();
        assembly ("memory-safe") {
            vault := create2(0, add(code, 32), mload(code), s)
        }
        require(vault != address(0), "create2");
        CrusaderVault(payable(vault)).initialize(owner, key, recoveryKey, ethLimit);
        emit VaultCreated(vault, owner, key.pkHash, recoveryKey);
    }

    function _salt(address owner, bytes32 pkHash, bytes32 recoveryKey, uint256 ethLimit, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(owner, pkHash, recoveryKey, ethLimit, salt));
    }

    function _initCode() private view returns (bytes memory) {
        return abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", implementation, hex"5af43d82803e903d91602b57fd5bf3");
    }

    function _predict(bytes32 s) private view returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), s, keccak256(_initCode()))))));
    }
}
