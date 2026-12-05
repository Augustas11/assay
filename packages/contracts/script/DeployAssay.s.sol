// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AssayAgentRegistry} from "../src/AssayAgentRegistry.sol";
import {AssayArena} from "../src/AssayArena.sol";
import {AssayEscrowGuard} from "../src/AssayEscrowGuard.sol";

interface VmDeploy {
    function envUint(string calldata name) external returns (uint256);
    function envAddress(string calldata name) external returns (address);
    function envOr(string calldata name, address defaultValue) external returns (address);
    function envOr(string calldata name, uint256 defaultValue) external returns (uint256);
    function startBroadcast() external;
    function stopBroadcast() external;
}

/// @notice Deployment script for Base Mainnet (8453) and Base Sepolia (84532).
contract DeployAssay {
    VmDeploy internal constant vm = VmDeploy(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant ANVIL_DEFAULT_0 = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
    address internal constant ANVIL_DEFAULT_1 = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;

    function run() external returns (address registryAddr, address guardAddr, address arenaAddr) {
        uint256 expectedChainId = vm.envUint("EXPECTED_CHAIN_ID");
        require(expectedChainId != 0 && block.chainid == expectedChainId, "Chain ID mismatch");

        address fallbackGov = vm.envOr("ASSAY_BLOXCHAIN_ACCOUNT_ADDRESS", address(0));
        address governance = vm.envOr("ASSAY_GOVERNANCE_ADDRESS", fallbackGov);
        require(governance != address(0), "Set ASSAY_GOVERNANCE_ADDRESS or ASSAY_BLOXCHAIN_ACCOUNT_ADDRESS");

        address auditorSigner = vm.envAddress("ASSAY_AUDITOR_EVM_ADDRESS");
        require(auditorSigner != address(0), "Zero auditor signer");
        if (block.chainid != 31337) {
            require(governance.code.length > 0, "Governance must be smart account/multisig on live networks");
            require(
                auditorSigner != ANVIL_DEFAULT_0 && auditorSigner != ANVIL_DEFAULT_1,
                "Reject default test signer on live networks"
            );
        }

        vm.startBroadcast();
        AssayAgentRegistry registry = new AssayAgentRegistry();
        AssayEscrowGuard guard = new AssayEscrowGuard(governance, auditorSigner, uint64(7 days));
        AssayArena arena = new AssayArena(governance);
        vm.stopBroadcast();

        return (address(registry), address(guard), address(arena));
    }
}
