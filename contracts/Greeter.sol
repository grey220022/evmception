// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Stores a message that anyone can change.
contract Greeter {
    string public greeting;
    address public lastWriter;

    event GreetingChanged(address indexed writer, string greeting);

    constructor(string memory initial) {
        greeting = initial;
        lastWriter = msg.sender;
    }

    function setGreeting(string calldata text) external {
        require(bytes(text).length > 0, "Greeter: empty text");
        greeting = text;
        lastWriter = msg.sender;
        emit GreetingChanged(msg.sender, text);
    }
}
