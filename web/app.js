import * as chain from './chain.js';
import { allStatic, canEncode, clean, encode, isStatic } from './abi.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const short = a => a.slice(0, 8) + '…' + a.slice(-4);

// Deployed copies of the examples, so the page also works without a wallet.
const LIVE = {
  Storage: '0xf3a6c32ab554d35dc2c6ebd71fe1053f70f5739e',
  Counter: '0xfb96e1ac61341cfac22175c498aa1e1810b46a38',
  Token: '0x987218a05bbc21d31c3154e6ce1a51f8b038ea20',
};

let built = {};    // contract name -> compiler output
let current = null; // the selected entry of built
let live = null;   // { address, slots } once deployed or attached
let busy = false;

// --- Compiler ---

const worker = new Worker('solc-worker.js');
const jobs = new Map();
let compilerState = 'loading', compilerError = '', jobId = 0;
worker.onmessage = ({ data }) => {
  if (data.id) {
    jobs.get(data.id)(data);
    jobs.delete(data.id);
  } else if (data.progress !== undefined) {
    if (!busy) status(`Loading the Solidity compiler: ${Math.round(data.progress * 100)}%`);
  } else if (data.ready) {
    compilerState = 'ready';
    if (!busy) status('Compiler ready: solc 0.8.30');
  } else if (data.fatal) {
    compilerState = 'failed';
    compilerError = data.fatal;
    status('');
    problem(`Could not load the Solidity compiler: ${data.fatal}. Reload to try again.`);
  }
};
const compileSource = source => new Promise(resolve => {
  jobs.set(++jobId, resolve);
  worker.postMessage({ id: jobId, source });
});

// --- Small UI helpers ---

function status(text) { $('status').textContent = text; }
function problem(text) {
  $('problem').textContent = text;
  $('problem').hidden = !text;
}
function refreshButtons() {
  $('compile').disabled = busy;
  $('compile').classList.toggle('main', !current);
  $('deploy').classList.toggle('main', !!current);
  $('deploy').disabled = busy || !current || !canEncode(ctorInputs());
  $('use').disabled = busy || !current;
  for (const id of ['sample', 'contract', 'code', 'connect', 'disconnect']) $(id).disabled = busy;
  for (const b of $('functions').querySelectorAll('button')) b.disabled = busy || b.dataset.off === '1';
  $('core').classList.toggle('busy', busy);
}
async function run(task, onError = problem) {
  if (busy) return;
  busy = true;
  problem('');
  refreshButtons();
  try {
    await task();
  } catch (e) {
    status('');
    onError(e.message);
  } finally {
    busy = false;
    refreshButtons();
  }
}

function argInputs(inputs) {
  return inputs.map((p, i) => el('label', {}, `${p.name || 'value ' + (i + 1)} (${p.type})`,
    el('input', { placeholder: { address: 'g1… or 0x…', bool: 'true or false', string: 'text' }[p.type] || (p.type.startsWith('bytes') ? '0x…' : '0'), spellcheck: false, autocomplete: 'off' })));
}
const readArgs = (box, inputs) => Promise.all([...box.querySelectorAll('input')].map((n, i) => clean(inputs[i].type, n.value)));

// --- Source and compile ---

function reset() {
  stop();
  built = {};
  current = live = null;
  $('pick').hidden = $('bytecode').hidden = $('state').hidden = $('calls').hidden = $('player').hidden = true;
  $('ctor').replaceChildren();
  $('core').classList.remove('live');
  $('core-name').textContent = 'Your contract';
  $('core-info').textContent = 'Compile to see its bytecode.';
  problem('');
  refreshButtons();
}

async function loadSample() {
  const name = $('sample').value;
  const res = await fetch(`samples/${name}.sol`);
  if (!res.ok) return problem('Could not load the example.');
  const text = await res.text();
  if ($('sample').value !== name) return;
  $('code').value = text;
  $('address').value = LIVE[name];
  reset();
}

async function compile() {
  if (compilerState === 'failed') throw new Error(`The Solidity compiler did not load: ${compilerError}`);
  reset();
  status(compilerState === 'ready' ? 'Compiling' : 'Compiling once the compiler has loaded');
  const { out, error } = await compileSource($('code').value);
  if (error) throw new Error(error);
  const errors = (out.errors || []).filter(e => e.severity === 'error');
  if (errors.length) throw new Error(errors.map(e => e.formattedMessage).join('\n'));
  built = Object.fromEntries(Object.entries(out.contracts?.['Contract.sol'] || {}).filter(([, c]) => c.evm.bytecode.object));
  const names = Object.keys(built);
  if (!names.length) throw new Error('No deployable contract in this source.');
  $('contract').replaceChildren(...names.map(n => el('option', {}, n)));
  $('contract').value = names.at(-1);
  $('pick').hidden = names.length < 2;
  select();
}

const ctorInputs = () => current?.abi.find(x => x.type === 'constructor')?.inputs || [];

function select() {
  stop();
  live = null;
  $('state').hidden = $('calls').hidden = $('player').hidden = true;
  $('core').classList.remove('live');
  const name = $('contract').value;
  current = { name, ...built[name] };
  const code = current.evm.bytecode.object;
  $('core-name').textContent = name;
  $('core-info').textContent = `Compiled to ${code.length / 2} bytes of EVM bytecode. Not deployed yet.`;
  $('bytecode').textContent = code;
  $('bytecode').hidden = false;
  $('ctor').replaceChildren(...argInputs(ctorInputs()));
  const first = $('ctor').querySelector('input');
  if (first && name === 'Token') first.value = '1000000';
  status('Compiled. Ready to deploy.');
  if (/\b(CALL|CALLCODE|DELEGATECALL|STATICCALL|CREATE2?)\b/.test(current.evm.deployedBytecode.opcodes)) {
    problem('This contract calls or creates other contracts. EVMception does not support that yet, so those functions will fail.');
  }
  if (!canEncode(ctorInputs())) problem('This page cannot fill in array or struct constructor arguments.');
  refreshButtons();
}

// --- Deploy and attach ---

async function deploy() {
  const inputs = ctorInputs();
  const values = await readArgs($('ctor'), inputs);
  // Constructor arguments are simply appended to the creation bytecode.
  const bytecode = '0x' + current.evm.bytecode.object + encode(inputs.map(i => i.type), values);
  const name = current.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 32) || 'Contract';
  const tx = await chain.transact('Deploy', [name, bytecode, '', ''], status);
  showBalance();
  const address = chain.deployedAddress(tx.events);
  if (!address) throw new Error('Deployed, but the address was not in the result. Transaction: ' + tx.hash);
  await attach(address);
  $('bytecode').hidden = false; // this contract was made from exactly this code
  status(`Deployed in block ${tx.height}, using ${tx.gas.toLocaleString('en')} gas.`);
}

async function attach(address) {
  address = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error('A contract address is 0x followed by 40 hex digits.');
  const state = await chain.contractState(address);
  live = { address, slots: null };
  $('address').value = address;
  showState(state);
  $('explorer').href = `${chain.WEB}:c/${address}`;
  $('state').hidden = $('calls').hidden = false;
  $('player').hidden = $('bytecode').hidden = true;
  $('core').classList.add('live');
  $('functions').replaceChildren(...current.abi.filter(x => x.type === 'function').map(functionRow));
}

function showState(state) {
  $('core-name').textContent = state.name;
  $('core-info').textContent = `Live at ${live.address}. ${state.size} bytes, ${state.txs} ${state.txs === 1 ? 'transaction' : 'transactions'}.`;
  const before = live.slots && new Map(live.slots.map(s => [s.slot, s.value]));
  const rows = state.slots.map(({ slot, value }) => {
    const dec = value.length <= 34 ? BigInt(value).toString() : '';
    return el('tr', { className: before && before.get(slot) !== value ? 'changed' : '' }, el('td', {}, slot), el('td', {}, value), el('td', {}, dec));
  });
  $('slots').replaceChildren(...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: 3 }, 'Empty'))]));
  live.slots = state.slots;
}

// --- Calls ---

function functionRow(f) {
  const types = f.inputs.map(i => i.type);
  const reads = f.stateMutability === 'view' || f.stateMutability === 'pure';
  const args = el('div', { className: 'args' }, ...(canEncode(f.inputs) ? argInputs(f.inputs) : []));
  const out = el('div', { className: 'out' });
  out.setAttribute('role', 'status');
  const say = (text, bad) => { out.textContent = text; out.classList.toggle('bad', !!bad); };
  const fail = text => say(text, true);

  const base = `${f.name}(${types.join(',')})`;
  // Return types the realm cannot format are shown as hex.
  const readable = f.outputs.length && f.outputs.every(o => isStatic(o.type) || o.type === 'string' || o.type === 'bytes');
  const sig = base + (readable ? `(${f.outputs.map(o => o.type).join(',')})` : '');
  const calldata = values => current.evm.methodIdentifiers[base] + encode(types, values);

  const read = async () => {
    say('Reading');
    say(await chain.call(live.address, sig, (await readArgs(args, f.inputs)).join(',')));
  };
  const write = async () => {
    const values = await readArgs(args, f.inputs);
    const data = calldata(values);
    // Simulate first: afterwards the state has already changed.
    const steps = await chain.trace(live.address, data).catch(() => null);
    const tx = allStatic(f.inputs)
      ? await chain.transact('Send', [live.address, sig, values.join(',')], say)
      : await chain.transact('SendRaw', [live.address, '0x' + data], say);
    showBalance();
    say(`Done in block ${tx.height}, using ${tx.gas.toLocaleString('en')} gas.`);
    showState(await chain.contractState(live.address));
    if (steps?.ok) showTrace(base, steps, 'Simulated just before your transaction.');
  };
  const step = async () => {
    say('Simulating');
    const t = await chain.trace(live.address, calldata(await readArgs(args, f.inputs)));
    say('');
    showTrace(base, t, 'Simulated on chain. Nothing was saved.');
    $('player').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
  };

  const blocked = !canEncode(f.inputs) ? 'This page cannot fill in array or struct arguments.'
    : reads && !allStatic(f.inputs) ? 'Reading with text or bytes arguments is not supported yet. You can still step through it.' : '';
  if (blocked) say(blocked);
  const button = (label, task, off, main) => {
    const b = el('button', { onclick: () => run(task, fail), className: main ? 'main' : '' }, label);
    b.dataset.off = off ? '1' : '0';
    return b;
  };
  return el('div', { className: 'fn' }, el('b', {}, f.name), args,
    el('div', { className: 'bar' },
      button(reads ? 'Read' : 'Send', reads ? read : write, blocked, !reads),
      button('Step through', step, !canEncode(f.inputs))), out);
}

// --- Step player ---

let steps = [], at = 0, timer = 0;

function showTrace(name, t, note) {
  stop();
  steps = t.steps;
  $('player').hidden = false;
  $('trace-title').textContent = `Inside ${name}`;
  const cut = t.total > steps.length ? ` Showing the first ${steps.length}.` : '';
  $('trace-info').textContent = `${note} ${t.total} EVM steps, sent from the zero address. Result: ${t.result}.${cut}`;
  $('ops').replaceChildren(...steps.map((s, i) => el('li', { onclick: () => { stop(); go(i); } }, el('span', {}, String(s.pc)), s.op)));
  $('seek').max = Math.max(0, steps.length - 1);
  go(0);
  if (!matchMedia('(prefers-reduced-motion:reduce)').matches) play();
}
function go(i) {
  if (!steps.length) return;
  at = Math.max(0, Math.min(i, steps.length - 1));
  const list = $('ops');
  list.querySelector('.on')?.classList.remove('on');
  const row = list.children[at];
  row.classList.add('on');
  list.scrollTop = row.offsetTop - list.clientHeight / 2;
  $('stack').replaceChildren(...(steps[at].stack.length ? steps[at].stack.map(v => el('li', {}, v === '…' ? v : '0x' + v)) : [el('li', {}, 'Empty')]));
  $('seek').value = at;
  $('pos').textContent = `${at + 1} of ${steps.length}`;
}
function play() {
  if (at >= steps.length - 1) go(0);
  $('play').textContent = 'Pause';
  timer = setInterval(() => {
    go(at + 1);
    if (at >= steps.length - 1) stop();
  }, 180);
}
function stop() {
  clearInterval(timer);
  timer = 0;
  $('play').textContent = 'Play';
}

// --- Wiring ---

let wallet = null;
chain.onAccount(account => {
  wallet = account;
  $('connect').hidden = !!account;
  $('wallet').hidden = !account;
  if (!account) return;
  $('wallet').classList.toggle('wrong', !account.right);
  $('wallet-net').textContent = account.right ? 'Adena connected, Onyx testnet' : `Adena is on ${account.chainId}, not Onyx`;
  $('wallet-address').textContent = short(account.address);
  $('wallet-address').title = account.address;
  $('wallet-balance').textContent = '';
  showBalance();
});
async function showBalance() {
  const address = wallet?.address;
  if (!address) return;
  const gnot = await chain.balance(address).catch(() => null);
  if (wallet?.address !== address || gnot === null) return;
  $('wallet-balance').textContent = gnot.toLocaleString('en', { maximumFractionDigits: 2 }) + ' GNOT';
}
$('connect').onclick = () => run(() => chain.connect());
$('disconnect').onclick = () => { chain.disconnect(); status('Wallet disconnected from this page.'); };
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(wallet.address);
    $('copy').textContent = 'Copied';
    setTimeout(() => { $('copy').textContent = 'Copy address'; }, 1500);
  } catch { problem('Could not copy. Your address: ' + wallet.address); }
};
$('sample').onchange = loadSample;
$('contract').onchange = () => { problem(''); select(); };
$('code').oninput = () => { if (current) { reset(); status('Source changed. Compile again.'); } };
$('compile').onclick = () => run(compile);
$('deploy').onclick = () => run(deploy);
$('attach').onsubmit = e => {
  e.preventDefault();
  run(async () => { await attach($('address').value); status('Connected to the live contract.'); });
};
$('play').onclick = () => (timer ? stop() : play());
$('back').onclick = () => { stop(); go(at - 1); };
$('next').onclick = () => { stop(); go(at + 1); };
$('seek').oninput = () => { stop(); go(Number($('seek').value)); };

loadSample();
