// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// A small NFT with the core ERC-721 functions. Anyone can mint.
/// Left out: safeTransferFrom, setApprovalForAll and supportsInterface.
contract NFT {
    string public constant name = "Inception Art";
    string public constant symbol = "DREAM";

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => address) public getApproved;
    mapping(uint256 => address) private owners;
    mapping(uint256 => string) private uris;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);

    /// Token numbers start at 1.
    function mint(string calldata uri) external returns (uint256 tokenId) {
        tokenId = ++totalSupply;
        owners[tokenId] = msg.sender;
        uris[tokenId] = uri;
        balanceOf[msg.sender] += 1;
        emit Transfer(address(0), msg.sender, tokenId);
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        address owner = owners[tokenId];
        require(owner != address(0), "NFT: no such token");
        return owner;
    }

    function tokenURI(uint256 tokenId) external view returns (string memory) {
        ownerOf(tokenId);
        return uris[tokenId];
    }

    function approve(address to, uint256 tokenId) external {
        require(msg.sender == ownerOf(tokenId), "NFT: not the owner");
        getApproved[tokenId] = to;
        emit Approval(msg.sender, to, tokenId);
    }

    function transferFrom(address from, address to, uint256 tokenId) external {
        require(from == ownerOf(tokenId), "NFT: wrong owner");
        require(msg.sender == from || msg.sender == getApproved[tokenId], "NFT: not allowed");
        require(to != address(0), "NFT: zero address");
        delete getApproved[tokenId];
        balanceOf[from] -= 1;
        balanceOf[to] += 1;
        owners[tokenId] = to;
        emit Transfer(from, to, tokenId);
    }
}
