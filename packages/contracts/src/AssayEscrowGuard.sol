// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AssayEscrowGuard
/// @notice Non-custodial Buyer DAO invoice escrow & dispute freeze guard controlled by Bloxchain AccountBlox
///         and gated by EIP-712 + Hedera HCS Assay logprob mystery-shopper attestations.
contract AssayEscrowGuard {
    uint8 public constant VERDICT_CONSISTENT = 1;
    uint8 public constant VERDICT_QUANT_DRIFT = 2;
    uint8 public constant VERDICT_MODEL_SWAP = 3;

    bytes32 public constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    bytes32 public constant ATTESTATION_TYPEHASH = keccak256(
        "AssayAttestation(bytes32 providerEnsNode,bytes32 modelIdHash,bytes32 artifactSha256,uint16 top1RateBps,int32 meanLogprobScaled,uint8 verdict,string hcsTopicId,uint64 hcsSeq,bytes32 scorecardSha256,uint64 windowEnd)"
    );

    struct AssayAttestation {
        bytes32 providerEnsNode;
        bytes32 modelIdHash;
        bytes32 artifactSha256;
        uint16 top1RateBps;
        int32 meanLogprobScaled;
        uint8 verdict;
        string hcsTopicId;
        uint64 hcsSeq;
        bytes32 scorecardSha256;
        uint64 windowEnd;
    }

    struct ProviderEscrow {
        address payoutRecipient;
        uint256 depositedWei;
        uint256 queuedSettlementWei;
        uint64 queuedReleaseAfter;
        bool frozen;
        bool disputeOpen;
        bytes32 lastScorecardSha256;
        uint8 lastVerdict;
    }

    address public governance; // Bloxchain AccountBlox smart account
    address public pendingGovernance;
    address public auditorSigner;
    uint64 public maxFreshness;
    bytes32 public immutable DOMAIN_SEPARATOR;

    mapping(bytes32 => ProviderEscrow) public escrows;
    mapping(bytes32 => mapping(address => uint256)) public depositorBalances;
    mapping(bytes32 => bool) public usedAttestations;
    mapping(bytes32 => uint64) public lastAttestationSeq;

    event PayoutRecipientSet(bytes32 indexed providerEnsNode, address indexed payoutRecipient);
    event EscrowDeposited(bytes32 indexed providerEnsNode, address indexed recipient, uint256 amountWei);
    event SettlementQueued(bytes32 indexed providerEnsNode, uint256 amountWei, uint64 releaseAfter);
    event SettlementReleased(bytes32 indexed providerEnsNode, address indexed recipient, uint256 amountWei, bytes32 scorecardSha256);
    event SettlementCancelled(bytes32 indexed providerEnsNode, uint256 amountWei);
    event ProviderFrozen(bytes32 indexed providerEnsNode, uint8 verdict, bytes32 scorecardSha256, string hcsTopicId, uint64 hcsSeq);
    event DisputeResolved(bytes32 indexed providerEnsNode, address indexed slashRecipient, uint256 refundedWei);
    event GovernanceTransferInitiated(address indexed currentGovernance, address indexed pendingGovernance);
    event GovernanceTransferred(address indexed previousGovernance, address indexed newGovernance);
    event AuditorSignerUpdated(address indexed previousSigner, address indexed newSigner);

    modifier onlyGovernance() {
        require(msg.sender == governance, "Only Bloxchain governance");
        _;
    }

    constructor(address _governance, address _auditorSigner, uint64 _maxFreshness) {
        require(_governance != address(0) && _auditorSigner != address(0), "Zero address");
        governance = _governance;
        auditorSigner = _auditorSigner;
        maxFreshness = _maxFreshness == 0 ? uint64(7 days) : _maxFreshness;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                EIP712_DOMAIN_TYPEHASH,
                keccak256(bytes("AssayEscrowGuard")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    function setPayoutRecipient(bytes32 providerEnsNode, address payoutRecipient) external onlyGovernance {
        require(providerEnsNode != bytes32(0) && payoutRecipient != address(0), "Invalid params");
        ProviderEscrow storage e = escrows[providerEnsNode];
        require(e.depositedWei == 0, "Escrow already funded");
        e.payoutRecipient = payoutRecipient;
        emit PayoutRecipientSet(providerEnsNode, payoutRecipient);
    }

    function depositEscrow(bytes32 providerEnsNode, address payoutRecipient) external payable {
        require(providerEnsNode != bytes32(0) && payoutRecipient != address(0), "Invalid params");
        require(msg.value > 0, "Zero deposit");
        ProviderEscrow storage e = escrows[providerEnsNode];
        require(e.payoutRecipient != address(0), "Recipient not set");
        require(e.payoutRecipient == payoutRecipient, "Recipient mismatch");
        depositorBalances[providerEnsNode][msg.sender] += msg.value;
        e.depositedWei += msg.value;
        emit EscrowDeposited(providerEnsNode, payoutRecipient, msg.value);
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

    function updateAuditorSigner(address newSigner) external onlyGovernance {
        require(newSigner != address(0), "Zero signer");
        address prev = auditorSigner;
        auditorSigner = newSigner;
        emit AuditorSignerUpdated(prev, newSigner);
    }

    function queueBatchSettlement(bytes32 providerEnsNode, uint256 amountWei, uint64 timelockSec) external onlyGovernance {
        ProviderEscrow storage e = escrows[providerEnsNode];
        require(!e.frozen && !e.disputeOpen, "Provider frozen");
        require(e.depositedWei >= amountWei && amountWei > 0, "Insufficient escrow");
        require(e.queuedSettlementWei == 0, "Settlement already queued");
        e.queuedSettlementWei = amountWei;
        e.queuedReleaseAfter = uint64(block.timestamp) + timelockSec;
        emit SettlementQueued(providerEnsNode, amountWei, e.queuedReleaseAfter);
    }

    function cancelQueuedSettlement(bytes32 providerEnsNode) external onlyGovernance {
        ProviderEscrow storage e = escrows[providerEnsNode];
        uint256 amt = e.queuedSettlementWei;
        require(amt > 0, "No queued settlement");
        e.queuedSettlementWei = 0;
        e.queuedReleaseAfter = 0;
        emit SettlementCancelled(providerEnsNode, amt);
    }

    function releaseBatchSettlement(
        AssayAttestation calldata attestation,
        bytes calldata signature
    ) external onlyGovernance {
        ProviderEscrow storage e = escrows[attestation.providerEnsNode];
        require(!e.frozen && !e.disputeOpen, "Provider frozen");
        require(e.queuedSettlementWei > 0, "No queued settlement");
        require(block.timestamp >= e.queuedReleaseAfter, "Timelock active");
        require(attestation.verdict == VERDICT_CONSISTENT, "Verdict not CONSISTENT");
        require(block.timestamp <= attestation.windowEnd + maxFreshness, "Attestation stale");
        require(_verifySignature(attestation, signature) == auditorSigner, "Invalid auditor sig");
        bytes32 digest = hashAttestation(attestation);
        require(!usedAttestations[digest], "Attestation already used");
        require(
            attestation.hcsSeq > lastAttestationSeq[attestation.providerEnsNode],
            "Stale HCS sequence"
        );
        usedAttestations[digest] = true;
        lastAttestationSeq[attestation.providerEnsNode] = attestation.hcsSeq;

        uint256 payout = e.queuedSettlementWei;
        e.queuedSettlementWei = 0;
        e.queuedReleaseAfter = 0;
        e.depositedWei -= payout;
        e.lastScorecardSha256 = attestation.scorecardSha256;
        e.lastVerdict = attestation.verdict;

        (bool ok, ) = e.payoutRecipient.call{value: payout}("");
        require(ok, "Payout transfer failed");
        emit SettlementReleased(attestation.providerEnsNode, e.payoutRecipient, payout, attestation.scorecardSha256);
    }

    /// @notice Permissionlessly freeze queued payouts and open a dispute when a signed Assay attestation reports cheating.
    function freezeAndOpenDispute(
        AssayAttestation calldata attestation,
        bytes calldata signature
    ) external {
        require(
            attestation.verdict == VERDICT_QUANT_DRIFT || attestation.verdict == VERDICT_MODEL_SWAP,
            "Only cheat verdicts freeze"
        );
        require(block.timestamp <= attestation.windowEnd + maxFreshness, "Attestation stale");
        require(_verifySignature(attestation, signature) == auditorSigner, "Invalid auditor sig");
        bytes32 digest = hashAttestation(attestation);
        require(!usedAttestations[digest], "Attestation already used");
        require(
            attestation.hcsSeq > lastAttestationSeq[attestation.providerEnsNode],
            "Stale HCS sequence"
        );
        usedAttestations[digest] = true;
        lastAttestationSeq[attestation.providerEnsNode] = attestation.hcsSeq;

        ProviderEscrow storage e = escrows[attestation.providerEnsNode];
        e.frozen = true;
        e.disputeOpen = true;
        e.queuedSettlementWei = 0;
        e.queuedReleaseAfter = 0;
        e.lastScorecardSha256 = attestation.scorecardSha256;
        e.lastVerdict = attestation.verdict;

        emit ProviderFrozen(
            attestation.providerEnsNode,
            attestation.verdict,
            attestation.scorecardSha256,
            attestation.hcsTopicId,
            attestation.hcsSeq
        );
    }

    function resolveDisputeRefund(bytes32 providerEnsNode, address refundRecipient) external onlyGovernance {
        require(refundRecipient != address(0), "Zero refund recipient");
        ProviderEscrow storage e = escrows[providerEnsNode];
        require(e.disputeOpen, "No open dispute");
        uint256 bal = e.depositedWei;
        e.depositedWei = 0;
        e.disputeOpen = false;
        e.frozen = false;
        if (bal > 0) {
            (bool ok, ) = refundRecipient.call{value: bal}("");
            require(ok, "Refund failed");
        }
        emit DisputeResolved(providerEnsNode, refundRecipient, bal);
    }

    function hashAttestation(AssayAttestation calldata a) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                ATTESTATION_TYPEHASH,
                a.providerEnsNode,
                a.modelIdHash,
                a.artifactSha256,
                a.top1RateBps,
                a.meanLogprobScaled,
                a.verdict,
                keccak256(bytes(a.hcsTopicId)),
                a.hcsSeq,
                a.scorecardSha256,
                a.windowEnd
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
    }

    function _verifySignature(AssayAttestation calldata a, bytes calldata sig) internal view returns (address) {
        require(sig.length == 65, "Invalid sig length");
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        require(v == 27 || v == 28, "Invalid v");
        // Enforce lower-s malleability protection (secp256k1n/2)
        require(uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0, "Invalid s");
        bytes32 digest = hashAttestation(a);
        return ecrecover(digest, v, r, s);
    }
}
