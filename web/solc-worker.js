// Runs the official Solidity compiler off the main thread.
// The build is pinned, and its SHA-256 is checked before it is executed.
const URL_SOLC = 'https://binaries.soliditylang.org/bin/soljson-v0.8.30+commit.73712a01.js';
const SHA256 = '81475c98b6d2094a821fd9d7b6278556d8095ccc23e0b8a1029b1c08a89cd4b2';

async function load() {
  const res = await fetch(URL_SOLC);
  if (!res.ok) throw new Error('compiler download failed: HTTP ' + res.status);
  const total = 9591828, chunks = [];
  let got = 0;
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    postMessage({ progress: Math.min(1, got / total) });
  }
  const blob = new Blob(chunks, { type: 'text/javascript' });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const hex = [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex !== SHA256) throw new Error('compiler checksum mismatch');

  const ready = new Promise(resolve => { self.Module = { onRuntimeInitialized: resolve }; });
  const url = URL.createObjectURL(blob);
  importScripts(url);
  URL.revokeObjectURL(url);
  if (!self.Module.calledRun) await ready;
  return self.Module.cwrap('solidity_compile', 'string', ['string', 'number', 'number']);
}

const compiler = load();
compiler.then(() => postMessage({ ready: true }), e => postMessage({ fatal: e.message }));

onmessage = async ({ data }) => {
  try {
    const compile = await compiler;
    const out = JSON.parse(compile(JSON.stringify({
      language: 'Solidity',
      sources: { 'Contract.sol': { content: data.source } },
      settings: {
        evmVersion: 'shanghai',
        optimizer: { enabled: true, runs: 200 },
        metadata: { appendCBOR: false, bytecodeHash: 'none' },
        outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.opcodes', 'evm.methodIdentifiers'] } },
      },
    }), 0, 0));
    postMessage({ id: data.id, out });
  } catch (e) {
    postMessage({ id: data.id, error: e.message });
  }
};
