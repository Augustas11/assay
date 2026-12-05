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

    function _isAnvilDefault(address addr) internal pure returns (bool) {
        return (
            addr == 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 ||
            addr == 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 ||
            addr == 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC ||
            addr == 0x90F79bf6EB2c4f870365E785982E1f101E93b906 ||
            addr == 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65 ||
            addr == 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc ||
            addr == 0x976EA74026E726554dB657fA54763abd0C3a0aa9 ||
            addr == 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955 ||
            addr == 0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f ||
            addr == 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720
        );
    }

    function run() external returns (address registryAddr, address guardAddr, address arenaAddr) {
        uint256 expectedChainId = vm.envUint("EXPECTED_CHAIN_ID");
        require(expectedChainId != 0 && block.chainid == expectedChainId, "Chain ID mismatch");

        address fallbackGov = vm.envOr("ASSAY_BLOXCHAIN_ACCOUNT_ADDRESS", address(0));
        address governance = vm.envOr("ASSAY_GOVERNANCE_ADDRESS", fallbackGov);
        require(governance != address(0), "Set ASSAY_GOVERNANCE_ADDRESS or ASSAY_BLOXCHAIN_ACCOUNT_ADDRESS");

        address auditorSigner = vm.envAddress("ASSAY_AUDITOR_EVM_ADDRESS");
        require(auditorSigner != address(0), "Zero auditor signer");
        if (block.chainid != 31337) {
            bytes memory govCode = governance.code;
            require(govCode.length > 0, "Governance must be smart account/multisig on live networks");
            require(
                !(govCode.length == 23 && govCode[0] == 0xef && govCode[1] == 0x01 && govCode[2] == 0x00),
                "Governance cannot be an EIP-7702 delegated EOA"
            );
            require(!_isAnvilDefault(governance), "Reject default test governance on live networks");
            require(!_isAnvilDefault(auditorSigner), "Reject default test signer on live networks");
        }

        vm.startBroadcast();
        AssayAgentRegistry registry = new AssayAgentRegistry();
        AssayEscrowGuard guard = new AssayEscrowGuard(governance, auditorSigner, uint64(7 days));
        AssayArena arena = new AssayArena(governance);
        vm.stopBroadcast();

        return (address(registry), address(guard), address(arena));
    }
}
