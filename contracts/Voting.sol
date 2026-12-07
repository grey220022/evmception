// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// The owner adds options, and each address votes once.
contract Voting {
    struct Option {
        string name;
        uint256 votes;
    }

    address public owner;
    Option[] public options; // numbered from 0
    mapping(address => bool) public hasVoted;

    event Voted(address indexed voter, uint256 option);

    constructor() {
        owner = msg.sender;
    }

    function addOption(string calldata name) external {
        require(msg.sender == owner, "Voting: only the owner");
        options.push(Option(name, 0));
    }

    function vote(uint256 option) external {
        require(option < options.length, "Voting: no such option");
        require(!hasVoted[msg.sender], "Voting: already voted");
        hasVoted[msg.sender] = true;
        options[option].votes += 1;
        emit Voted(msg.sender, option);
    }

    function optionCount() external view returns (uint256) {
        return options.length;
    }

    /// The first option wins a tie.
    function winner() external view returns (string memory name, uint256 votes) {
        require(options.length > 0, "Voting: no options");
        uint256 best = 0;
        for (uint256 i = 1; i < options.length; i++) {
            if (options[i].votes > options[best].votes) best = i;
        }
        return (options[best].name, options[best].votes);
    }
}
