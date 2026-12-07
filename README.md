# EVMception

**Deploy and run Solidity on gno.land, and port EVM projects to Gno seamlessly, with no contract rewrite.**

Our vision is seamless porting for every EVM project. Today it works for self-contained contracts such as tokens, NFTs and voting. Contracts that call other contracts or hold native coins are not supported yet; see [Limits](#limits).

## How it works

EVMception is a virtual machine inside a virtual machine: an EVM written in Gno, running unmodified Solidity bytecode.

```
Solidity → solc → EVM bytecode → EVM written in Gno → GnoVM
```

gno.land only accepts Gno source code. EVMception is one Gno realm that interprets EVM bytecode, so a Solidity contract is deployed by calling a function. No Gno code is generated per contract.

## Try it

- **Web demo:** https://evmception.vercel.app (needs Adena on the Onyx testnet)
- **Realm on Onyx:** [`r/g1ktz9muwq80k0mzv53n52zhe6snqyg2h48jd86x/evmception`](https://onyx.testnets.gno.land/r/g1ktz9muwq80k0mzv53n52zhe6snqyg2h48jd86x/evmception)
- **Interpreter library, for use in your own realm:** [`p/g1ktz9muwq80k0mzv53n52zhe6snqyg2h48jd86x/evm`](https://onyx.testnets.gno.land/p/g1ktz9muwq80k0mzv53n52zhe6snqyg2h48jd86x/evm)

## What works

- **Self-contained Solidity contracts run on Gno with no source changes.** Six examples are included, and each one gives the same results as a real EVM:

  | Contract | What it shows |
  | --- | --- |
  | `Storage`, `Counter` | State, events, revert reasons |
  | `Token` | ERC-20 with constructor arguments, mappings and allowances |
  | `NFT` | Core ERC-721 functions: mint, approve, transfer |
  | `Voting` | Structs, arrays, loops, owner-only functions |
  | `Greeter` | Short and long strings |

- Bring your own: paste a contract into the web demo, then compile, deploy and call it.
- Gno accounts are EVM accounts: both are 20 bytes, so `msg.sender` is your real `g1…` address.
- Contract addresses follow Ethereum's `CREATE` rule.
- Readable calls: `transfer(address,uint256)(bool)` with `g1…, 250`, no manual ABI encoding.
- An on-chain debugger: step through any call in gnoweb, opcode by opcode, with the stack.

## Is it correct?

`scripts/gen-vectors.js` asks a real EVM (anvil, Shanghai rules) for answers, and the Gno tests must match them byte for byte: 3,888 opcode programs and 85 calls to six whole contracts, including return data, revert data and events. `TLOAD`, `TSTORE` and `MCOPY` are covered by hand-written tests instead.

## Limits

- No calls between contracts, no `CREATE`, no native value, no precompiles.
- EVM gas is not metered; the GnoVM meters execution. `gasleft()` returns a constant.
- Interpretation is expensive. On a local chain an ERC-20 transfer used about 54M Gno gas.
- Experimental and unaudited. Do not use it with anything valuable.

## Layout

| Path | Contents |
| --- | --- |
| `gno/p/evm` | The interpreter and ABI helpers, a stateless library |
| `gno/r/evmception` | The realm: `Deploy`, `Send`, `SendRaw`, `Query`, web pages |
| `contracts` | Demo Solidity contracts and their bytecode. `web/samples` holds copies of the `.sol` files |
| `scripts` | Compile, generate test vectors, deploy |

## Use

Needs `gno` and `gnokey` v1.8.0.

```sh
(cd gno/p/evm && gno test .)
(cd gno/r/evmception && gno test .)
npm i solc && node scripts/compile.js   # after editing contracts/
scripts/deploy.sh <key-name>            # Onyx testnet by default
```

## Web demo

`web/` is a static page with no backend and no build step. It compiles Solidity in the browser with the official solc 0.8.30 build, deploys through the Adena wallet, calls the contract, and plays back each EVM step.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory web
```

Open http://localhost:8000. You need the Adena wallet with Onyx test coins to deploy a contract and call it. Opening `index.html` directly from disk does not work. To publish it, upload the contents of `web/` to any static host.
