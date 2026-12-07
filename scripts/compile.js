// Compiles contracts/*.sol to contracts/*.hex (creation bytecode). Needs: npm i solc
const fs = require('fs'), path = require('path');
const solc = require(process.env.SOLC_JS || 'solc');
const dir = path.join(__dirname, '..', 'contracts');
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sol'))) {
  const input = {
    language: 'Solidity',
    sources: { [file]: { content: fs.readFileSync(path.join(dir, file), 'utf8') } },
    settings: { evmVersion: 'shanghai', optimizer: { enabled: true, runs: 200 }, metadata: { appendCBOR: false, bytecodeHash: 'none' },
      outputSelection: { '*': { '*': ['evm.bytecode.object'] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  for (const e of out.errors || []) console.error(e.formattedMessage);
  for (const [name, c] of Object.entries(out.contracts[file])) {
    fs.writeFileSync(path.join(dir, name + '.hex'), c.evm.bytecode.object + '\n');
    console.log(name, c.evm.bytecode.object.length / 2, 'bytes');
  }
}
