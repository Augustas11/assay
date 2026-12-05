// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AssayArena} from "../src/AssayArena.sol";

interface VmArena {
    function prank(address msgSender) external;
    function warp(uint256 newTimestamp) external;
    function expectRevert(bytes calldata revertData) external;
    function deal(address account, uint256 newBalance) external;
}

contract AssayArenaTest {
    VmArena internal constant vm = VmArena(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal governance = address(0xB10C);
    address internal agentOne = address(0xA111);
    address internal agentTwo = address(0xA222);
    address internal rubberstampBot = address(0xBAD1);

    AssayArena internal arena;

    string internal constant REVEALED_ENS = "cutrate-q4.providers.assay.eth";
    string internal constant REVEALED_URL = "https://target-04.assay.example/v1/chat/completions";
    bytes32 internal constant REVEAL_SALT = keccak256("round-4-salt");

    function setUp() public {
        vm.warp(1_796_450_500);
        arena = new AssayArena(governance);
        vm.deal(governance, 5 ether);
        vm.deal(agentOne, 2 ether);
        vm.deal(agentTwo, 2 ether);
        vm.deal(rubberstampBot, 2 ether);
    }

    function _openDefaultRound() internal returns (uint256) {
        bytes32 commitment = keccak256(abi.encode(REVEALED_ENS, REVEALED_URL, REVEAL_SALT));
        vm.prank(governance);
        return arena.openRound{value: 0.01 ether}(
            commitment,
            "Qwen/Qwen2.5-1.5B-Instruct",
            0.001 ether,
            uint64(1 hours)
        );
    }

    function test_BondToEnterAndByoToolSubmission() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        uint8 verdictDrift = arena.VERDICT_QUANT_DRIFT();
        vm.prank(agentOne);
        arena.submitVerdict(
            roundId,
            verdictDrift,
            keccak256("scorecard-agent-one"),
            "byo-vllm-probe"
        );

        (
            bool bonded,
            uint256 bondDeposited,
            bool submitted,
            uint8 verdict,
            bytes32 scHash,
            string memory toolTag,
            ,
            ,
        ) = arena.submissions(roundId, agentOne);

        require(bonded && bondDeposited == 0.001 ether, "Expected bond recorded");
        require(submitted && verdict == 2, "Expected QUANT_DRIFT verdict");
        require(scHash == keccak256("scorecard-agent-one"), "Unexpected scorecard hash");
        require(keccak256(bytes(toolTag)) == keccak256("byo-vllm-probe"), "Unexpected toolTag");
    }

    function test_AccurateAuditorsSplitBountyAndSlashedBond() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        arena.postBondToEnter{value: 0.001 ether}(roundId);
        vm.prank(agentTwo);
        arena.postBondToEnter{value: 0.001 ether}(roundId);
        vm.prank(rubberstampBot);
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        vm.prank(agentOne);
        arena.submitVerdict(roundId, 2, keccak256("s1"), "assay-prefill-cli");
        vm.prank(agentTwo);
        arena.submitVerdict(roundId, 2, keccak256("s2"), "byo-vllm-probe");
        vm.prank(rubberstampBot);
        arena.submitVerdict(roundId, 1, keccak256("s3"), "byo-trivia-only");

        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(governance);
        arena.settleRound(roundId, 2, REVEALED_ENS, REVEALED_URL, REVEAL_SALT);

        // Bounty (0.01 ether) + slashed rubberstamp bond (0.001 ether) = 0.011 ether split across 2 winners = 0.0055 ether each
        uint256 expectedShare = 0.0055 ether;
        require(
            arena.claimableRewards(agentOne) == 0.001 ether + expectedShare,
            "Winner 1 claimable mismatch"
        );
        require(
            arena.claimableRewards(agentTwo) == 0.001 ether + expectedShare,
            "Winner 2 claimable mismatch"
        );
        require(arena.claimableRewards(rubberstampBot) == 0, "Slashed bot should earn nothing");

        (, , uint32 slashedCount, ) = arena.leaderboardStats(rubberstampBot);
        require(slashedCount == 1, "Expected slash recorded");

        uint256 beforeBal = agentOne.balance;
        vm.prank(agentOne);
        arena.claimRewards();
        require(agentOne.balance == beforeBal + 0.001 ether + expectedShare, "Claim failed");
    }

    function test_UnbondedAuditorCannotSubmitVerdict() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        vm.expectRevert(bytes("Bond required"));
        arena.submitVerdict(roundId, 2, keccak256("s1"), "assay-prefill-cli");
    }

    function test_InvalidCommitmentRevealReverts() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(governance);
        vm.expectRevert(bytes("Commitment mismatch"));
        arena.settleRound(roundId, 2, "wrong.providers.assay.eth", REVEALED_URL, REVEAL_SALT);
    }

    function test_ExactBondEnforcedOnUnderpayAndOverpay() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        vm.expectRevert(bytes("Exact bond required"));
        arena.postBondToEnter{value: 0.0005 ether}(roundId);

        vm.prank(agentOne);
        vm.expectRevert(bytes("Exact bond required"));
        arena.postBondToEnter{value: 0.002 ether}(roundId);
    }

    function test_DuplicateBondAndDuplicateSubmissionRevert() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        vm.prank(agentOne);
        vm.expectRevert(bytes("Already bonded"));
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        vm.prank(agentOne);
        arena.submitVerdict(roundId, 2, keccak256("s1"), "assay-prefill-cli");

        vm.prank(agentOne);
        vm.expectRevert(bytes("Already submitted"));
        arena.submitVerdict(roundId, 2, keccak256("s1"), "assay-prefill-cli");
    }

    function test_SubmissionAfterDeadlineReverts() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(agentOne);
        vm.expectRevert(bytes("Round closed"));
        arena.submitVerdict(roundId, 2, keccak256("late"), "assay-prefill-cli");
    }

    function test_NonGovernanceCannotSettleRound() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        vm.expectRevert(bytes("Only governance"));
        arena.settleRound(roundId, 2, REVEALED_ENS, REVEALED_URL, REVEAL_SALT);
    }

    function test_ZeroWinnersRefundsSubmittersAndSlashesNonSubmitters() public {
        uint256 roundId = _openDefaultRound();

        // agentOne bonds AND submits (wrong verdict); rubberstampBot bonds and griefs (never submits)
        vm.prank(agentOne);
        arena.postBondToEnter{value: 0.001 ether}(roundId);
        vm.prank(agentOne);
        arena.submitVerdict(roundId, 1, keccak256("s-wrong"), "assay-prefill-cli");

        vm.prank(rubberstampBot);
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(governance);
        arena.settleRound(roundId, 2, REVEALED_ENS, REVEALED_URL, REVEAL_SALT);

        require(
            arena.claimableRewards(agentOne) == 0.001 ether,
            "Submitter bond must refund when zero winners"
        );
        require(
            arena.claimableRewards(rubberstampBot) == 0,
            "Non-submitter bond must be slashed on zero winners (L2-A)"
        );
        (, , uint32 nonSubSlashed, ) = arena.leaderboardStats(rubberstampBot);
        require(nonSubSlashed == 1, "Non-submitter slash must be recorded");
        require(
            arena.claimableRewards(governance) == 0.01 ether + 0.001 ether,
            "Opener receives bounty plus slashed non-submitter bond"
        );
    }

    function test_OpenRoundEnforcesBondAndBountyCaps() public {
        bytes32 commitment = keccak256(abi.encode(REVEALED_ENS, REVEALED_URL, REVEAL_SALT));
        vm.prank(governance);
        vm.expectRevert(bytes("Bond below minimum"));
        arena.openRound{value: 0.01 ether}(commitment, "m", 1 wei, uint64(1 hours));

        vm.prank(governance);
        vm.expectRevert(bytes("Bond exceeds cap"));
        arena.openRound{value: 0.01 ether}(commitment, "m", 0.002 ether, uint64(1 hours));

        vm.prank(governance);
        vm.expectRevert(bytes("Bounty exceeds cap"));
        arena.openRound{value: 0.02 ether}(commitment, "m", 0.001 ether, uint64(1 hours));

        vm.prank(governance);
        vm.expectRevert(bytes("Invalid duration"));
        arena.openRound{value: 0.01 ether}(commitment, "m", 0.001 ether, uint64(31 days));
    }

    function test_EarlySettleBeforeDeadlineRevertsAndMaxAuditorsEnforced() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(governance);
        vm.expectRevert(bytes("Commit window active"));
        arena.settleRound(roundId, 2, REVEALED_ENS, REVEALED_URL, REVEAL_SALT);

        uint256 cap = arena.MAX_AUDITORS();
        for (uint256 i = 0; i < cap; i++) {
            address auditor = address(uint160(0x10000 + i));
            vm.deal(auditor, 1 ether);
            vm.prank(auditor);
            arena.postBondToEnter{value: 0.001 ether}(roundId);
        }

        address extra = address(uint160(0x20000));
        vm.deal(extra, 1 ether);
        vm.prank(extra);
        vm.expectRevert(bytes("Round full"));
        arena.postBondToEnter{value: 0.001 ether}(roundId);
    }

    function test_RefundExpiredRoundReturnsBondsAndBountyPermissionlessly() public {
        uint256 roundId = _openDefaultRound();

        vm.prank(agentOne);
        arena.postBondToEnter{value: 0.001 ether}(roundId);
        vm.prank(agentTwo);
        arena.postBondToEnter{value: 0.001 ether}(roundId);

        // Before deadline + 3d grace -> revert
        vm.warp(block.timestamp + 2 hours);
        vm.prank(agentOne);
        vm.expectRevert(bytes("Grace period active"));
        arena.refundExpiredRound(roundId);

        // After 1h duration + 3d grace -> anyone can trigger refund
        vm.warp(block.timestamp + 3 days + 1);
        vm.prank(agentOne);
        arena.refundExpiredRound(roundId);

        require(arena.claimableRewards(agentOne) == 0.001 ether, "Agent 1 bond must refund");
        require(arena.claimableRewards(agentTwo) == 0.001 ether, "Agent 2 bond must refund");
        require(arena.claimableRewards(governance) == 0.01 ether, "Bounty must refund to opener");

        uint256 beforeBal = agentOne.balance;
        vm.prank(agentOne);
        arena.claimRewards();
        require(agentOne.balance == beforeBal + 0.001 ether, "Claim after expiry failed");
    }

    function test_ArenaTwoStepGovernanceTransfer() public {
        address newGov = address(0x9999);
        vm.prank(governance);
        arena.transferGovernance(newGov);

        vm.prank(agentOne);
        vm.expectRevert(bytes("Not pending governance"));
        arena.acceptGovernance();

        vm.prank(newGov);
        arena.acceptGovernance();
        require(arena.governance() == newGov, "Arena governance must rotate");
    }
}
