// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AssayAgentRegistry} from "../src/AssayAgentRegistry.sol";
import {AssayEscrowGuard} from "../src/AssayEscrowGuard.sol";

interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address msgSender) external;
    function warp(uint256 newTimestamp) external;
    function expectRevert(bytes calldata revertData) external;
    function deal(address account, uint256 newBalance) external;
}

contract AssayEscrowGuardTest {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant AUDITOR_PK = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    address internal governance = address(0xB10C);
    address internal honestHost = address(0x1111);
    address internal cheaterHost = address(0x2222);
    address internal buyerTreasury = address(0x3333);

    AssayAgentRegistry internal registry;
    AssayEscrowGuard internal guard;
    address internal auditor;

    bytes32 internal constant HONEST_NODE = keccak256("honest-fp16.providers.assay.eth");
    bytes32 internal constant CHEATER_NODE = keccak256("cutrate-q4.providers.assay.eth");

    function setUp() public {
        vm.warp(1_796_450_100);
        auditor = vm.addr(AUDITOR_PK);
        registry = new AssayAgentRegistry();
        guard = new AssayEscrowGuard(governance, auditor, uint64(7 days));
        vm.prank(governance);
        guard.setPayoutRecipient(HONEST_NODE, honestHost);
        vm.prank(governance);
        guard.setPayoutRecipient(CHEATER_NODE, cheaterHost);
        vm.deal(buyerTreasury, 10 ether);
    }

    function _sign(AssayEscrowGuard.AssayAttestation memory a) internal returns (bytes memory) {
        bytes32 digest = guard.hashAttestation(a);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AUDITOR_PK, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_RegisterAgentReturnsSequentialId() public {
        vm.prank(honestHost);
        uint256 id1 = registry.registerAgent(HONEST_NODE, "https://assay.example/honest.json");
        vm.prank(cheaterHost);
        uint256 id2 = registry.registerAgent(CHEATER_NODE, "https://assay.example/cheater.json");
        require(id1 == 1 && id2 == 2, "Expected sequential agent IDs");

        address attacker = address(0x9999);
        vm.prank(attacker);
        vm.expectRevert(bytes("ENS node already registered"));
        registry.registerAgent(HONEST_NODE, "https://evil.example/hijack.json");
    }

    function test_ConsistentAttestationReleasesSettlementAfterAccountBlox1sTimelock() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(HONEST_NODE, honestHost);

        vm.prank(governance);
        guard.queueBatchSettlement(HONEST_NODE, 0.5 ether, 1);

        AssayEscrowGuard.AssayAttestation memory att = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: HONEST_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x4b9e)),
            top1RateBps: 9167,
            meanLogprobScaled: -2800,
            verdict: 1,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 1,
            scorecardSha256: keccak256("scorecard-honest"),
            windowEnd: uint64(block.timestamp)
        });
        bytes memory sig = _sign(att);

        // Before 1s timelock matures -> revert
        vm.prank(governance);
        vm.expectRevert(bytes("Timelock active"));
        guard.releaseBatchSettlement(att, sig);

        vm.warp(block.timestamp + 1);
        uint256 beforeBal = honestHost.balance;
        vm.prank(governance);
        guard.releaseBatchSettlement(att, sig);
        require(honestHost.balance == beforeBal + 0.5 ether, "Honest host should receive payout");
    }

    function test_QuantDriftFreezesEscrowAndBlocksPayout() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(CHEATER_NODE, cheaterHost);

        vm.prank(governance);
        guard.queueBatchSettlement(CHEATER_NODE, 0.5 ether, 1);

        AssayEscrowGuard.AssayAttestation memory cheatAtt = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: CHEATER_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x4b9e)),
            top1RateBps: 4167,
            meanLogprobScaled: -8500,
            verdict: 2, // QUANT_DRIFT
            hcsTopicId: "0.0.5004021",
            hcsSeq: 2,
            scorecardSha256: keccak256("scorecard-cheat"),
            windowEnd: uint64(block.timestamp)
        });
        bytes memory sig = _sign(cheatAtt);

        // Anyone (watchdog or buyer) can freeze using the signed QUANT_DRIFT proof
        guard.freezeAndOpenDispute(cheatAtt, sig);

        (, , uint256 queued, , bool frozen, bool disputeOpen, , uint8 lastVerdict) = guard.escrows(CHEATER_NODE);
        require(frozen && disputeOpen && queued == 0 && lastVerdict == 2, "Cheater escrow must be frozen");

        // Governance resolves dispute by refunding Buyer DAO treasury
        uint256 beforeRefund = buyerTreasury.balance;
        vm.prank(governance);
        guard.resolveDisputeRefund(CHEATER_NODE, buyerTreasury);
        require(buyerTreasury.balance == beforeRefund + 1 ether, "Buyer DAO should recover frozen funds");
    }

    function test_StaleAttestationReverts() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(HONEST_NODE, honestHost);

        vm.prank(governance);
        guard.queueBatchSettlement(HONEST_NODE, 0.5 ether, 1);

        AssayEscrowGuard.AssayAttestation memory staleAtt = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: HONEST_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x4b9e)),
            top1RateBps: 9167,
            meanLogprobScaled: -2800,
            verdict: 1,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 1,
            scorecardSha256: keccak256("scorecard-stale"),
            windowEnd: uint64(block.timestamp - 8 days)
        });
        bytes memory sig = _sign(staleAtt);

        vm.warp(block.timestamp + 2);
        vm.prank(governance);
        vm.expectRevert(bytes("Attestation stale"));
        guard.releaseBatchSettlement(staleAtt, sig);
    }

    function test_ConsistentVerdictCannotFreezeEscrow() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(HONEST_NODE, honestHost);

        AssayEscrowGuard.AssayAttestation memory okAtt = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: HONEST_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x4b9e)),
            top1RateBps: 9167,
            meanLogprobScaled: -2800,
            verdict: 1,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 3,
            scorecardSha256: keccak256("scorecard-consistent"),
            windowEnd: uint64(block.timestamp)
        });
        bytes memory sig = _sign(okAtt);

        vm.expectRevert(bytes("Only cheat verdicts freeze"));
        guard.freezeAndOpenDispute(okAtt, sig);
    }

    function test_ModelSwapPermissionlesslyFreezesEscrow() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(CHEATER_NODE, cheaterHost);

        AssayEscrowGuard.AssayAttestation memory swapAtt = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: CHEATER_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x1111)),
            top1RateBps: 1200,
            meanLogprobScaled: -14500,
            verdict: 3, // MODEL_SWAP
            hcsTopicId: "0.0.5004021",
            hcsSeq: 4,
            scorecardSha256: keccak256("scorecard-swap"),
            windowEnd: uint64(block.timestamp)
        });
        bytes memory sig = _sign(swapAtt);

        guard.freezeAndOpenDispute(swapAtt, sig);
        (, , uint256 queued, , bool frozen, bool disputeOpen, , uint8 lastVerdict) = guard.escrows(CHEATER_NODE);
        require(frozen && disputeOpen && queued == 0 && lastVerdict == 3, "MODEL_SWAP must freeze escrow");
    }

    function test_InvalidSignerRevertsFreeze() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(CHEATER_NODE, cheaterHost);

        AssayEscrowGuard.AssayAttestation memory att = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: CHEATER_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x4b9e)),
            top1RateBps: 4167,
            meanLogprobScaled: -8500,
            verdict: 2,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 5,
            scorecardSha256: keccak256("scorecard-bad-sig"),
            windowEnd: uint64(block.timestamp)
        });
        bytes32 digest = guard.hashAttestation(att);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0x1234, digest);
        bytes memory badSig = abi.encodePacked(r, s, v);

        vm.expectRevert(bytes("Invalid auditor sig"));
        guard.freezeAndOpenDispute(att, badSig);
    }

    function test_CancelQueuedSettlementResetsQueueAndBlocksRelease() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(HONEST_NODE, honestHost);

        vm.prank(governance);
        guard.queueBatchSettlement(HONEST_NODE, 0.5 ether, 1);

        vm.prank(governance);
        guard.cancelQueuedSettlement(HONEST_NODE);

        (, , uint256 queued, , , , , ) = guard.escrows(HONEST_NODE);
        require(queued == 0, "Queued settlement should be cleared");

        AssayEscrowGuard.AssayAttestation memory att = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: HONEST_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x4b9e)),
            top1RateBps: 9167,
            meanLogprobScaled: -2800,
            verdict: 1,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 6,
            scorecardSha256: keccak256("scorecard-cancelled"),
            windowEnd: uint64(block.timestamp)
        });
        bytes memory sig = _sign(att);

        vm.warp(block.timestamp + 2);
        vm.prank(governance);
        vm.expectRevert(bytes("No queued settlement"));
        guard.releaseBatchSettlement(att, sig);
    }

    function test_EscrowPayoutRecipientIsLockedAgainstHijack() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 5 ether}(HONEST_NODE, honestHost);

        address attacker = address(0x6666);
        vm.deal(attacker, 1 ether);
        vm.prank(attacker);
        vm.expectRevert(bytes("Recipient mismatch"));
        guard.depositEscrow{value: 1}(HONEST_NODE, attacker);

        // Governance cannot overwrite recipient after escrow is funded
        vm.prank(governance);
        vm.expectRevert(bytes("Escrow already funded"));
        guard.setPayoutRecipient(HONEST_NODE, attacker);

        // Unregistered node cannot be front-run with 1-wei deposit before governance sets recipient (L2-B)
        bytes32 unsetNode = keccak256("unset-node.providers.assay.eth");
        vm.prank(attacker);
        vm.expectRevert(bytes("Recipient not set"));
        guard.depositEscrow{value: 1}(unsetNode, attacker);

        (address lockedRecipient, uint256 depWei, , , , , , ) = guard.escrows(HONEST_NODE);
        require(lockedRecipient == honestHost && depWei == 5 ether, "Recipient must remain honestHost");
        require(guard.depositorBalances(HONEST_NODE, buyerTreasury) == 5 ether, "Depositor balance tracked");
    }

    function test_ZeroRefundRecipientRevertsAndGovernanceRotationWorks() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(CHEATER_NODE, cheaterHost);

        AssayEscrowGuard.AssayAttestation memory swapAtt = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: CHEATER_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x1111)),
            top1RateBps: 1200,
            meanLogprobScaled: -14500,
            verdict: 3,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 7,
            scorecardSha256: keccak256("scorecard-zero-refund"),
            windowEnd: uint64(block.timestamp)
        });
        guard.freezeAndOpenDispute(swapAtt, _sign(swapAtt));

        vm.prank(governance);
        vm.expectRevert(bytes("Zero refund recipient"));
        guard.resolveDisputeRefund(CHEATER_NODE, address(0));

        address newGov = address(0x9999);
        address newSigner = address(0x7777);
        vm.prank(governance);
        guard.transferGovernance(newGov);
        vm.prank(newGov);
        guard.acceptGovernance();
        require(guard.governance() == newGov, "Governance should rotate");

        vm.prank(newGov);
        guard.updateAuditorSigner(newSigner);
        require(guard.auditorSigner() == newSigner, "Signer should rotate");
    }

    function test_AttestationReplayAndStaleHcsSeqRevert() public {
        vm.prank(buyerTreasury);
        guard.depositEscrow{value: 1 ether}(CHEATER_NODE, cheaterHost);

        AssayEscrowGuard.AssayAttestation memory att10 = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: CHEATER_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x1111)),
            top1RateBps: 1200,
            meanLogprobScaled: -14500,
            verdict: 3,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 10,
            scorecardSha256: keccak256("scorecard-seq-10"),
            windowEnd: uint64(block.timestamp)
        });
        bytes memory sig10 = _sign(att10);
        guard.freezeAndOpenDispute(att10, sig10);

        // Exact attestation replay reverts
        vm.expectRevert(bytes("Attestation already used"));
        guard.freezeAndOpenDispute(att10, sig10);

        // Re-resolve and verify older/equal hcsSeq cannot replay freeze
        vm.prank(governance);
        guard.resolveDisputeRefund(CHEATER_NODE, buyerTreasury);

        AssayEscrowGuard.AssayAttestation memory olderAtt = AssayEscrowGuard.AssayAttestation({
            providerEnsNode: CHEATER_NODE,
            modelIdHash: keccak256("Qwen/Qwen2.5-1.5B-Instruct"),
            artifactSha256: bytes32(uint256(0x1111)),
            top1RateBps: 1200,
            meanLogprobScaled: -14500,
            verdict: 2,
            hcsTopicId: "0.0.5004021",
            hcsSeq: 10,
            scorecardSha256: keccak256("scorecard-seq-10-other"),
            windowEnd: uint64(block.timestamp)
        });
        bytes memory olderSig = _sign(olderAtt);
        vm.expectRevert(bytes("Stale HCS sequence"));
        guard.freezeAndOpenDispute(olderAtt, olderSig);
    }
}
