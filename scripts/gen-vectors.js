// Asks a real EVM (anvil) for the right answers and writes them as a Gno test file.
// Usage: anvil --hardfork shanghai --port 8599 &  node scripts/gen-vectors.js http://127.0.0.1:8599
const fs = require('fs'), path = require('path');
const url = process.argv[2] || 'http://127.0.0.1:8545';
const root = path.join(__dirname, '..');
let id = 0;
async function rpc(method, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) { const e = new Error(j.error.message); e.data = j.error.data; throw e; }
  return j.result;
}
const M = 1n << 256n, w = v => (((v % M) + M) % M).toString(16).padStart(64, '0');
const hx = n => n.toString(16).padStart(2, '0');
// Push operands so the first one ends on top, run op, return the top word.
const prog = (op, args) => [...args].reverse().map(a => '7f' + w(a)).join('') + hx(op) + '5f5260205ff3';
const edge = [0n, 1n, 2n, 7n, -1n, -2n, -7n, 1n << 255n, (1n << 255n) - 1n, 1n << 64n, (1n << 128n) + 12345n,
  0x123456789abcdef0fedcba98765432100f1e2d3c4b5a69788796a5b4c3d2e1f0n];
const small = [0n, 1n, 3n, 8n, 30n, 31n, 32n, 64n, 65n, 128n, 192n, 200n, 255n, 256n, 1n << 64n, -1n];

(async () => {
  const progs = [];
  for (const op of [1, 2, 3, 4, 5, 6, 7, 0x10, 0x11, 0x12, 0x13, 0x14, 0x16, 0x17, 0x18])
    for (const a of edge) for (const b of edge) progs.push(prog(op, [a, b]));
  for (const op of [0x0b, 0x1a, 0x1b, 0x1c, 0x1d]) for (const a of small) for (const b of edge) progs.push(prog(op, [a, b]));
  for (const a of edge) for (const b of small.slice(0, 8)) progs.push(prog(0x0a, [a, b]));
  for (const op of [0x15, 0x19]) for (const a of edge) progs.push(prog(op, [a]));
  for (const op of [8, 9]) for (const a of edge.slice(4)) for (const b of edge.slice(4)) for (const n of [0n, 1n, 7n, -1n, edge[10]]) progs.push(prog(op, [a, b, n]));
  // Memory, hashing, calldata past the end, MSIZE, truncated PUSH.
  progs.push('7f' + w(edge[11]) + '5f5260205f2060205260405ff3', '60aa60215359' + '5f5260205ff3', '5f355f5260205ff3',
    '60ff60005560005460015560015460005260206000f3', '365f5260205ff3', '385f5260205ff3', '60206000600039' + '60205ff3', '60015b5f5260205ff3');
  const cases = [];
  for (const p of progs) cases.push([p, (await rpc('eth_call', [{ data: '0x' + p }, 'latest'])).slice(2)]);

  // Whole contracts: the same calls, in order, against a real EVM.
  const [alice, bob] = await rpc('eth_accounts', []);
  const pad = a => a.slice(2).toLowerCase().padStart(64, '0');
  const MAX = w(-1n);
  // ABI encoding of a single string argument.
  const str = t => { const h = Buffer.from(t).toString('hex'); return w(32n) + w(BigInt(h.length / 2)) + h.padEnd(Math.ceil(h.length / 64) * 64, '0'); };
  const plans = {
    Counter: ['', [[alice, '06661abd'], [alice, '2baeceb7'], [alice, 'd09de08a'], [bob, 'd09de08a'], [bob, '06661abd'], [alice, '2baeceb7'], [alice, '06661abd'], [alice, 'deadbeef']]],
    Token: [w(1000n), [[alice, '06fdde03'], [alice, '95d89b41'], [alice, '313ce567'], [alice, '18160ddd'], [alice, '70a08231' + pad(alice)],
      [alice, 'a9059cbb' + pad(bob) + w(250n)], [bob, 'a9059cbb' + pad(alice) + w(251n)], [alice, 'a9059cbb' + w(0n) + w(1n)],
      [bob, '095ea7b3' + pad(alice) + w(100n)], [alice, 'dd62ed3e' + pad(bob) + pad(alice)], [alice, '23b872dd' + pad(bob) + pad(alice) + w(60n)],
      [alice, '23b872dd' + pad(bob) + pad(alice) + w(41n)], [alice, 'a9059cbb' + pad(alice) + w(5n)], [alice, 'a9059cbb' + pad(bob) + MAX],
      [alice, '70a08231' + pad(alice)], [alice, '70a08231' + pad(bob)], [alice, 'dd62ed3e' + pad(bob) + pad(alice)], [alice, '70a08231']]],
    Storage: ['', [[alice, '2e64cec1'], [alice, '6057361d' + w(42n)], [bob, '2e64cec1'], [bob, '6057361d' + MAX], [alice, '2e64cec1'], [alice, '6057361d' + w(0n)], [alice, '2e64cec1'], [alice, '6057361d']]],
    // Strings above and below 32 bytes are stored differently, so switch between them.
    Greeter: [str('Hello, gno.land!'), [[alice, 'ef690cc0'], [alice, '670d5864'], [bob, 'a4136862' + str('A much longer greeting that needs more than one storage slot to fit')],
      [alice, 'ef690cc0'], [alice, '670d5864'], [alice, 'a4136862' + str('你好')], [alice, 'ef690cc0'], [alice, 'a4136862' + str('')], [alice, 'a4136862' + str('x'.repeat(31))],
      [alice, 'ef690cc0'], [alice, 'a4136862' + str('y'.repeat(32))], [alice, 'ef690cc0'], [alice, 'a4136862' + w(32n) + w(99n)]]],
    Voting: ['', [[alice, '8da5cb5b'], [alice, 'dfbf53ae'], [bob, 'edc550dc' + str('Rust')], [alice, 'edc550dc' + str('Go')], [alice, 'edc550dc' + str('Gno')], [alice, 'e32fe90b'],
      [alice, 'dfbf53ae'], [alice, '0121b93f' + w(1n)], [alice, '0121b93f' + w(0n)], [bob, '0121b93f' + w(2n)], [alice, '09eef43e' + pad(alice)], [alice, '09eef43e' + pad(bob)],
      [alice, 'dfbf53ae'], [bob, '0121b93f' + w(0n)], [alice, 'dfbf53ae'], [alice, '409e2205' + w(0n)], [alice, '409e2205' + w(1n)], [alice, '409e2205' + w(2n)]]],
    NFT: ['', [[alice, '06fdde03'], [alice, '95d89b41'], [alice, '6352211e' + w(1n)], [alice, 'd85d3d27' + str('ipfs://example/1')], [bob, 'd85d3d27' + str('ipfs://example/a-longer-address-that-needs-two-slots')],
      [alice, '18160ddd'], [alice, '6352211e' + w(1n)], [alice, 'c87b56dd' + w(2n)], [alice, 'c87b56dd' + w(3n)], [bob, '23b872dd' + pad(alice) + pad(bob) + w(1n)],
      [bob, '095ea7b3' + pad(bob) + w(1n)], [alice, '095ea7b3' + pad(bob) + w(1n)], [alice, '081812fc' + w(1n)], [bob, '23b872dd' + pad(bob) + pad(alice) + w(1n)],
      [bob, '23b872dd' + pad(alice) + w(0n) + w(1n)], [bob, '23b872dd' + pad(alice) + pad(bob) + w(1n)], [alice, '6352211e' + w(1n)], [alice, '081812fc' + w(1n)],
      [alice, '70a08231' + pad(alice)], [alice, '70a08231' + pad(bob)]]],
  };
  const scen = [];
  for (const [name, [args, calls]] of Object.entries(plans)) {
    const code = fs.readFileSync(path.join(root, 'contracts', name + '.hex'), 'utf8').trim() + args;
    const nonce = Number(await rpc('eth_getTransactionCount', [alice, 'latest']));
    const wait = async h => { for (;;) { const r = await rpc('eth_getTransactionReceipt', [h]); if (r) return r; } };
    const dep = await wait(await rpc('eth_sendTransaction', [{ from: alice, data: '0x' + code, gas: '0x4c4b40' }]));
    const addr = dep.contractAddress, rows = [];
    for (const [from, data] of calls) {
      const tx = { from, to: addr, data: '0x' + data, gas: '0x4c4b40' };
      let ret, ok = true, logs = '';
      try { ret = await rpc('eth_call', [tx, 'latest']); } catch (e) { ok = false; ret = typeof e.data === 'string' ? e.data : '0x'; }
      const r = await wait(await rpc('eth_sendTransaction', [tx]).catch(e => { throw new Error('send: ' + e.message); }));
      if ((r.status === '0x1') !== ok) throw new Error('call and transaction disagree');
      logs = r.logs.map(l => l.topics.map(t => t.slice(2)).join('') + ':' + l.data.slice(2)).join(';');
      rows.push([from.slice(2), data, ok, ret.slice(2), logs]);
    }
    scen.push({ name, code, nonce, from: alice.slice(2), addr: addr.slice(2).toLowerCase(), runtime: (await rpc('eth_getCode', [addr, 'latest'])).slice(2), rows });
  }

  const q = s => '"' + s + '"';
  let out = '// Code generated by scripts/gen-vectors.js from a real EVM (anvil). DO NOT EDIT.\npackage evm\n\n';
  out += '// {bytecode, expected return data}\nvar opVectors = [][2]string{\n' + cases.map(c => `\t{${q(c[0])}, ${q(c[1])}},`).join('\n') + '\n}\n\n';
  out += 'type callVector struct {\n\tfrom, input string\n\tok bool\n\tret, logs string\n}\n\ntype scenario struct {\n\tname, code, from string\n\tnonce uint64\n\taddr, runtime string\n\tcalls []callVector\n}\n\nvar scenarios = []scenario{\n';
  for (const s of scen) out += `\t{\n\t\t${q(s.name)}, ${q(s.code)}, ${q(s.from)},\n\t\t${s.nonce},\n\t\t${q(s.addr)}, ${q(s.runtime)},\n\t\t[]callVector{\n` + s.rows.map(r => `\t\t\t{${q(r[0])}, ${q(r[1])}, ${r[2]}, ${q(r[3])}, ${q(r[4])}},`).join('\n') + '\n\t\t},\n\t},\n';
  out += '}\n';
  fs.writeFileSync(path.join(root, 'gno/p/evm/vectors_test.gno'), out);
  console.log(cases.length, 'opcode vectors,', scen.reduce((n, s) => n + s.rows.length, 0), 'contract calls');
})().catch(e => { console.error(e); process.exit(1); });
