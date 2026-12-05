// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AssayAgentRegistry
/// @notice Minimal ENSIP-25 target registry on Ethereum Sepolia assigning sequential agentIds to ENSv2 subnames.
contract AssayAgentRegistry {
    struct AgentRecord {
        address owner;
        bytes32 ensNode;
        string metadataURI;
        uint64 registeredAt;
    }

    uint256 public nextAgentId = 1;
    mapping(uint256 => AgentRecord) public agents;
    mapping(bytes32 => uint256) public nodeToAgentId;

    event AgentRegistered(
        uint256 indexed agentId,
        bytes32 indexed ensNode,
        address indexed owner,
        string metadataURI
    );

    function registerAgent(bytes32 ensNode, string calldata metadataURI) external returns (uint256 agentId) {
        require(ensNode != bytes32(0), "Invalid ENS node");
        uint256 existingId = nodeToAgentId[ensNode];
        require(existingId == 0 || agents[existingId].owner == msg.sender, "ENS node already registered");
        agentId = nextAgentId++;
        agents[agentId] = AgentRecord({
            owner: msg.sender,
            ensNode: ensNode,
            metadataURI: metadataURI,
            registeredAt: uint64(block.timestamp)
        });
        nodeToAgentId[ensNode] = agentId;
        emit AgentRegistered(agentId, ensNode, msg.sender, metadataURI);
    }
}
