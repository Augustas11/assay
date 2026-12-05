// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AssayAgentRegistry} from "../src/AssayAgentRegistry.sol";
import {AssayArena} from "../src/AssayArena.sol";
import {AssayEscrowGuard} from "../src/AssayEscrowGuard.sol";

interface VmBroadcast {
    function envAddress(string calldata name) external returns (address);
    function envOr(string calldata name, bool defaultValue) external returns (bool);
    function startBroadcast() external;
    function stopBroadcast() external;
}

contract DeploySepolia {
    VmBroadcast internal constant vm = VmBroadcast(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external returns (address registryAddr, address guardAddr, address arenaAddr) {
        address governance = vm.envAddress("ASSAY_BLOXCHAIN_ACCOUNT_ADDRESS");
        address auditorSigner = vm.envAddress("ASSAY_AUDITOR_EVM_ADDRESS");
        bool openInitialRound = vm.envOr("ASSAY_OPEN_INITIAL_ROUND", false);

        vm.startBroadcast();
        AssayAgentRegistry registry = new AssayAgentRegistry();
        AssayEscrowGuard guard = new AssayEscrowGuard(governance, auditorSigner, uint64(7 days));
        AssayArena arena = new AssayArena(governance);
        if (openInitialRound) {
            arena.openRound{value: 0.01 ether}(
                keccak256("assay-round-1"),
                "Qwen/Qwen2.5-1.5B-Instruct",
                0.005 ether,
                uint64(1 days)
            );
        }
        vm.stopBroadcast();

        return (address(registry), address(guard), address(arena));
    }
}
