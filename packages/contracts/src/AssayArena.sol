// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AssayArena
/// @notice Bonded multi-agent verification marketplace for AI compute purity.
///         Agents stake a micro-bond to enter an active round and unlock blinded targets,
///         submit verdicts using Assay's scorer or BYO tools, and earn slashed bonds + bounties.
contract AssayArena {
    uint8 public constant VERDICT_CONSISTENT = 1;
    uint8 public constant VERDICT_QUANT_DRIFT = 2;
    uint8 public constant VERDICT_MODEL_SWAP = 3;
    uint64 public constant SETTLE_GRACE = 3 days;
    uint64 public constant MAX_DURATION_SEC = 30 days;
    uint256 public constant MAX_AUDITORS = 128;
    uint256 public constant MIN_BOND_WEI = 0.0001 ether;
    uint256 public constant MAX_BOND_WEI = 0.001 ether;
    uint256 public constant MAX_BOUNTY_WEI = 0.01 ether;

    struct AuditRound {
        uint256 roundId;
        address opener;
        bytes32 targetCommitment;
        string claimedModelId;
        uint256 bondWei;
        uint256 bountyPoolWei;
        uint64 commitDeadline;
        bool settled;
        uint8 consensusVerdict;
        string revealedTargetEns;
        address[] bondedAuditors;
    }

    struct AuditorSubmission {
        bool bonded;
        uint256 bondDeposited;
        bool submitted;
        uint8 verdict;
        bytes32 scorecardSha256;
        string toolTag;
        uint64 submittedAt;
        bool rewarded;
        bool slashed;
    }

    struct AuditorStats {
        uint32 roundsEntered;
        uint32 accurateVerdicts;
        uint32 slashedCount;
        uint256 totalEarnedWei;
    }

    address public governance;
    address public pendingGovernance;
    uint256 public nextRoundId = 1;

    mapping(uint256 => AuditRound) internal rounds;
    mapping(uint256 => mapping(address => AuditorSubmission)) public submissions;
    mapping(address => AuditorStats) public leaderboardStats;
    mapping(address => uint256) public claimableRewards;

    event RoundOpened(
        uint256 indexed roundId,
        bytes32 indexed targetCommitment,
        string claimedModelId,
        uint256 bondWei,
        uint256 bountyPoolWei,
        uint64 commitDeadline
    );
    event BondPosted(uint256 indexed roundId, address indexed auditor, uint256 bondWei);
    event VerdictSubmitted(
        uint256 indexed roundId,
        address indexed auditor,
        uint8 verdict,
        bytes32 scorecardSha256,
        string toolTag
    );
    event RoundSettled(
        uint256 indexed roundId,
        uint8 groundTruthVerdict,
        string revealedTargetEns,
        uint256 winnerCount,
        uint256 slashedCount
    );
    event RoundRefunded(
        uint256 indexed roundId,
        uint256 refundedAuditors,
        uint256 refundedBountyWei
    );
    event RewardsClaimed(address indexed recipient, uint256 amountWei);
    event GovernanceTransferInitiated(address indexed currentGovernance, address indexed pendingGovernance);
    event GovernanceTransferred(address indexed previousGovernance, address indexed newGovernance);

    modifier onlyGovernance() {
        require(msg.sender == governance, "Only governance");
        _;
    }

    constructor(address _governance) {
        require(_governance != address(0), "Zero governance");
        governance = _governance;
    }

    function openRound(
        bytes32 targetCommitment,
        string calldata claimedModelId,
        uint256 bondWei,
        uint64 durationSec
    ) external payable onlyGovernance returns (uint256 roundId) {
        require(targetCommitment != bytes32(0), "Invalid commitment");
        require(bondWei >= MIN_BOND_WEI, "Bond below minimum");
        require(bondWei <= MAX_BOND_WEI, "Bond exceeds cap");
        require(msg.value <= MAX_BOUNTY_WEI, "Bounty exceeds cap");
        require(durationSec > 0 && durationSec <= MAX_DURATION_SEC, "Invalid duration");

        roundId = nextRoundId++;
        AuditRound storage r = rounds[roundId];
        r.roundId = roundId;
        r.opener = msg.sender;
        r.targetCommitment = targetCommitment;
        r.claimedModelId = claimedModelId;
        r.bondWei = bondWei;
        r.bountyPoolWei = msg.value;
        r.commitDeadline = uint64(block.timestamp) + durationSec;

        emit RoundOpened(
            roundId,
            targetCommitment,
            claimedModelId,
            bondWei,
            msg.value,
            r.commitDeadline
        );
    }

    function postBondToEnter(uint256 roundId) external payable {
        AuditRound storage r = rounds[roundId];
        require(r.roundId != 0, "Unknown round");
        require(!r.settled, "Round settled");
        require(block.timestamp <= r.commitDeadline, "Round closed");

        AuditorSubmission storage sub = submissions[roundId][msg.sender];
        require(!sub.bonded, "Already bonded");
        require(r.bondedAuditors.length < MAX_AUDITORS, "Round full");
        require(msg.value == r.bondWei, "Exact bond required");

        sub.bonded = true;
        sub.bondDeposited = msg.value;
        r.bondedAuditors.push(msg.sender);
        leaderboardStats[msg.sender].roundsEntered += 1;

        emit BondPosted(roundId, msg.sender, msg.value);
    }

    function submitVerdict(
        uint256 roundId,
        uint8 verdict,
        bytes32 scorecardSha256,
        string calldata toolTag
    ) external {
        AuditRound storage r = rounds[roundId];
        require(r.roundId != 0, "Unknown round");
        require(!r.settled, "Round settled");
        require(block.timestamp <= r.commitDeadline, "Round closed");

        AuditorSubmission storage sub = submissions[roundId][msg.sender];
        require(sub.bonded, "Bond required");
        require(!sub.submitted, "Already submitted");
        require(verdict >= VERDICT_CONSISTENT && verdict <= VERDICT_MODEL_SWAP, "Invalid verdict");
        require(scorecardSha256 != bytes32(0), "Invalid scorecard hash");
        require(bytes(toolTag).length > 0, "Empty toolTag");

        sub.submitted = true;
        sub.verdict = verdict;
        sub.scorecardSha256 = scorecardSha256;
        sub.toolTag = toolTag;
        sub.submittedAt = uint64(block.timestamp);

        emit VerdictSubmitted(roundId, msg.sender, verdict, scorecardSha256, toolTag);
    }

    function settleRound(
        uint256 roundId,
        uint8 groundTruthVerdict,
        string calldata revealedTargetEns,
        string calldata revealedEndpoint,
        bytes32 revealSalt
    ) external onlyGovernance {
        AuditRound storage r = rounds[roundId];
        require(r.roundId != 0, "Unknown round");
        require(!r.settled, "Round settled");
        require(block.timestamp > r.commitDeadline, "Commit window active");
        require(
            groundTruthVerdict >= VERDICT_CONSISTENT && groundTruthVerdict <= VERDICT_MODEL_SWAP,
            "Invalid ground truth"
        );
        require(
            keccak256(abi.encode(revealedTargetEns, revealedEndpoint, revealSalt)) ==
                r.targetCommitment,
            "Commitment mismatch"
        );

        uint256 winnerCount = _countWinners(roundId, r.bondedAuditors, groundTruthVerdict);
        uint256 slashedCount = 0;

        if (winnerCount > 0) {
            uint256 slashedPool;
            (slashedCount, slashedPool) = _tallySlashes(
                roundId,
                r.bondedAuditors,
                groundTruthVerdict
            );
            _distributeWinnerRewards(
                roundId,
                r.bondedAuditors,
                groundTruthVerdict,
                r.bountyPoolWei + slashedPool,
                winnerCount
            );
        } else {
            slashedCount = _settleNoWinners(roundId, r);
        }

        r.settled = true;
        r.consensusVerdict = groundTruthVerdict;
        r.revealedTargetEns = revealedTargetEns;

        emit RoundSettled(roundId, groundTruthVerdict, revealedTargetEns, winnerCount, slashedCount);
    }

    /// @notice Permissionless escape hatch if governance fails to settle a round before deadline + SETTLE_GRACE.
    function refundExpiredRound(uint256 roundId) external {
        AuditRound storage r = rounds[roundId];
        require(r.roundId != 0, "Unknown round");
        require(!r.settled, "Round settled");
        require(block.timestamp > r.commitDeadline + SETTLE_GRACE, "Grace period active");

        r.settled = true;
        uint256 len = r.bondedAuditors.length;
        for (uint256 i = 0; i < len; i++) {
            address auditor = r.bondedAuditors[i];
            AuditorSubmission storage sub = submissions[roundId][auditor];
            if (sub.bonded && sub.bondDeposited > 0) {
                uint256 deposit = sub.bondDeposited;
                sub.bondDeposited = 0;
                claimableRewards[auditor] += deposit;
            }
        }
        if (r.bountyPoolWei > 0) {
            claimableRewards[r.opener] += r.bountyPoolWei;
        }
        emit RoundRefunded(roundId, len, r.bountyPoolWei);
    }

    function transferGovernance(address newGov) external onlyGovernance {
        require(newGov != address(0), "Zero governance");
        pendingGovernance = newGov;
        emit GovernanceTransferInitiated(governance, newGov);
    }

    function acceptGovernance() external {
        require(msg.sender == pendingGovernance, "Not pending governance");
        address prev = governance;
        governance = pendingGovernance;
        pendingGovernance = address(0);
        emit GovernanceTransferred(prev, governance);
    }

    function _settleNoWinners(
        uint256 roundId,
        AuditRound storage r
    ) internal returns (uint256 slashedCount) {
        address[] storage auditors = r.bondedAuditors;
        uint256 len = auditors.length;
        uint256 forfeitedToOpener = 0;
        for (uint256 i = 0; i < len; i++) {
            address auditor = auditors[i];
            AuditorSubmission storage sub = submissions[roundId][auditor];
            if (sub.bonded && sub.bondDeposited > 0) {
                uint256 deposit = sub.bondDeposited;
                sub.bondDeposited = 0;
                if (sub.submitted) {
                    claimableRewards[auditor] += deposit;
                } else {
                    sub.slashed = true;
                    leaderboardStats[auditor].slashedCount += 1;
                    slashedCount += 1;
                    forfeitedToOpener += deposit;
                }
            }
        }
        uint256 openerTotal = r.bountyPoolWei + forfeitedToOpener;
        if (openerTotal > 0) {
            claimableRewards[r.opener] += openerTotal;
        }
    }

    function _countWinners(
        uint256 roundId,
        address[] storage auditors,
        uint8 groundTruthVerdict
    ) internal view returns (uint256 winnerCount) {
        uint256 len = auditors.length;
        for (uint256 i = 0; i < len; i++) {
            AuditorSubmission storage sub = submissions[roundId][auditors[i]];
            if (sub.submitted && sub.verdict == groundTruthVerdict) {
                winnerCount += 1;
            }
        }
    }

    function _tallySlashes(
        uint256 roundId,
        address[] storage auditors,
        uint8 groundTruthVerdict
    ) internal returns (uint256 slashedCount, uint256 slashedPool) {
        uint256 len = auditors.length;
        for (uint256 i = 0; i < len; i++) {
            address auditor = auditors[i];
            AuditorSubmission storage sub = submissions[roundId][auditor];
            if (sub.submitted && sub.verdict == groundTruthVerdict) {
                leaderboardStats[auditor].accurateVerdicts += 1;
            } else {
                sub.slashed = true;
                leaderboardStats[auditor].slashedCount += 1;
                slashedPool += sub.bondDeposited;
                slashedCount += 1;
            }
        }
    }

    function _distributeWinnerRewards(
        uint256 roundId,
        address[] storage auditors,
        uint8 groundTruthVerdict,
        uint256 totalDistributable,
        uint256 winnerCount
    ) internal {
        uint256 share = totalDistributable / winnerCount;
        uint256 len = auditors.length;
        uint256 distributed = 0;
        for (uint256 i = 0; i < len; i++) {
            address auditor = auditors[i];
            AuditorSubmission storage sub = submissions[roundId][auditor];
            if (sub.submitted && sub.verdict == groundTruthVerdict) {
                sub.rewarded = true;
                claimableRewards[auditor] += sub.bondDeposited + share;
                leaderboardStats[auditor].totalEarnedWei += share;
                distributed += share;
            }
        }
        uint256 dust = totalDistributable - distributed;
        if (dust > 0) {
            claimableRewards[governance] += dust;
        }
    }

    function claimRewards() external {
        uint256 amt = claimableRewards[msg.sender];
        require(amt > 0, "Nothing to claim");
        claimableRewards[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amt}("");
        require(ok, "Reward transfer failed");
        emit RewardsClaimed(msg.sender, amt);
    }

    function getRoundSummary(uint256 roundId)
        external
        view
        returns (
            bytes32 targetCommitment,
            string memory claimedModelId,
            uint256 bondWei,
            uint256 bountyPoolWei,
            uint64 commitDeadline,
            bool settled,
            uint8 consensusVerdict,
            string memory revealedTargetEns,
            uint256 bondedCount
        )
    {
        AuditRound storage r = rounds[roundId];
        return (
            r.targetCommitment,
            r.claimedModelId,
            r.bondWei,
            r.bountyPoolWei,
            r.commitDeadline,
            r.settled,
            r.consensusVerdict,
            r.revealedTargetEns,
            r.bondedAuditors.length
        );
    }
}
