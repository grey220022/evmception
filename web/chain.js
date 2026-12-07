// Talks to the chain (public RPC) and to the Adena wallet. No backend.
export const REALM = 'gno.land/r/g1ktz9muwq80k0mzv53n52zhe6snqyg2h48jd86x/evmception';
export const WEB = 'https://onyx.testnets.gno.land/r/g1ktz9muwq80k0mzv53n52zhe6snqyg2h48jd86x/evmception';
const RPC = 'https://rpc.onyx.testnets.gno.land';
const CHAIN = 'onyx-1';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const toB64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const fromB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s || ''), c => c.charCodeAt(0)));

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error('RPC error: HTTP ' + res.status);
  return res.json();
}

// The node wraps realm panics in a long trace; keep the panic message only.
function reason(base) {
  const m = /VM panic: (.*)/.exec(base.Log || '') || /panic: (.*)/.exec(base.Log || '');
  return m ? m[1] : base.Error?.value || base.Error?.['@type'] || 'unknown error';
}

async function query(path, data) {
  const r = await rpc('abci_query', { path, data: toB64(data), height: '0', prove: false });
  if (r.error) throw new Error(r.error.data || r.error.message);
  const base = r.result.response.ResponseBase;
  if (base.Error) throw new Error(reason(base));
  return fromB64(base.Data);
}

// evalString evaluates a realm function that returns one string.
async function evalString(fn, ...args) {
  const out = await query('vm/qeval', `${REALM}.${fn}(${args.map(a => JSON.stringify(a)).join(', ')})`);
  const m = /^\((".*") string\)\s*$/s.exec(out);
  if (!m) throw new Error('unexpected answer: ' + out);
  return JSON.parse(m[1]);
}

export const call = (contract, sig, args) => evalString('Query', contract, sig, args);
export const evmAddress = g1 => evalString('EVMAddress', g1);

export async function contractState(address) {
  const md = await query('vm/qrender', `${REALM}:c/${address}`);
  if (md.startsWith('# Not found')) throw new Error('There is no contract at this address.');
  const storage = md.split('## Storage')[1] || '';
  return {
    name: /^# (.*)/.exec(md)[1],
    size: Number(/Runtime code: (\d+)/.exec(md)?.[1] || 0),
    txs: Number(/Transactions: (\d+)/.exec(md)?.[1] || 0),
    slots: [...storage.matchAll(/^\| `([^`]+)` \| `(0x[0-9a-f]*)` \|/gm)].map(m => ({ slot: m[1], value: m[2] })),
  };
}

export async function trace(address, calldata) {
  const md = await query('vm/qrender', `${REALM}:trace/${address}/${calldata}`);
  const result = /^- Result: (.*)/m.exec(md)?.[1].replaceAll('`', '') || '';
  return {
    result,
    ok: result.startsWith('success'),
    total: Number(/^- Steps: (\d+)/m.exec(md)?.[1] || 0),
    steps: [...md.matchAll(/^\| \d+ \| (\d+) \| \*\*(.+?)\*\* \| (.*?) ?\|$/gm)].map(m => ({
      pc: Number(m[1]), op: m[2], stack: [...m[3].matchAll(/`([^`]+)`|…/g)].map(x => x[1] || '…'),
    })),
  };
}

// --- Adena ---

let account = null; // { address, right }: right is whether the wallet is on our network
let notify = () => {};
let listening = false;
export const onAccount = fn => { notify = fn; };
function setAccount(data) {
  account = data && { address: data.address, right: data.chainId === CHAIN, chainId: data.chainId };
  notify(account);
}

// Adena has no disconnect call for pages, so this only forgets the account here.
export const disconnect = () => setAccount(null);

export async function balance(address) {
  const coins = JSON.parse(await query('bank/balances/' + address, ''));
  return Number(/(\d+)ugnot/.exec(coins)?.[1] || 0) / 1e6;
}

// Follow account and network changes made inside the wallet.
function listen(w) {
  if (listening) return;
  listening = true;
  const refresh = async () => {
    if (!account) return;
    const r = await w.GetAccount();
    if (account) setAccount(ok(r) ? r.data : null);
  };
  w.On('changedAccount', refresh);
  w.On('changedNetwork', refresh);
}

async function adena() {
  for (let i = 0; i < 10 && !window.adena; i++) await sleep(100);
  if (!window.adena) throw new Error('Adena wallet not found. Install it from adena.app, then reload this page.');
  return window.adena;
}

const ok = (r, ...types) => r.status === 'success' || types.includes(r.type);
function walletError(r) {
  if (/REJECTED$/.test(r.type)) return new Error('Cancelled in the wallet.');
  if (r.type === 'WALLET_LOCKED') return new Error('Adena is locked. Unlock it and try again.');
  const detail = r.data?.log || r.data?.error?.message || r.data?.error;
  return new Error([r.message || r.type, typeof detail === 'string' ? detail : ''].filter(Boolean).join(' '));
}

export async function connect() {
  const w = await adena();
  let r = await w.AddEstablish('EVMception');
  if (!ok(r, 'ALREADY_CONNECTED')) throw walletError(r);
  r = await w.GetAccount();
  if (!ok(r)) throw walletError(r);
  if (r.data.chainId !== CHAIN) {
    let s = await w.SwitchNetwork(CHAIN);
    if (s.type === 'UNADDED_NETWORK') {
      const a = await w.AddNetwork({ chainId: CHAIN, chainName: 'Onyx testnet', rpcUrl: RPC });
      if (!ok(a, 'NETWORK_ALREADY_EXISTS')) throw walletError(a);
      s = await w.SwitchNetwork(CHAIN);
    }
    if (!ok(s, 'REDUNDANT_CHANGE_REQUEST')) throw walletError(s);
    r = await w.GetAccount();
    if (!ok(r)) throw walletError(r);
  }
  setAccount(r.data);
  listen(w);
  return account.address;
}

// transact signs with Adena, then waits for the result in a block: the wallet
// reports success once the node accepts a transaction, before it has run.
export async function transact(func, args, onStage) {
  onStage('Waiting for Adena');
  const caller = await connect(); // the user may have switched account or network
  const r = await window.adena.DoContract({
    messages: [{ type: '/vm.m_call', value: { caller, send: '', pkg_path: REALM, func, args } }],
    memo: '',
  }, { isVisibleResult: false });
  if (!ok(r)) throw walletError(r);
  const hash = normalizeHash(r.data.hash);
  onStage('Waiting for the block');
  for (let i = 0; i < 60; i++) {
    const t = await rpc('tx', { hash }).catch(() => ({}));
    if (t.result) {
      const { ResponseBase: base, GasUsed } = t.result.tx_result;
      if (base.Error) throw new Error(reason(base));
      return { hash, height: t.result.height, gas: Number(GasUsed), events: base.Events || [] };
    }
    await sleep(1000);
  }
  throw new Error('No result after a minute. The transaction may still go through: ' + hash);
}

function normalizeHash(h) {
  if (!/^(0x)?[0-9a-f]{64}$/i.test(h)) return h;
  return btoa(String.fromCharCode(...h.replace(/^0x/, '').match(/../g).map(b => parseInt(b, 16))));
}

export function deployedAddress(events) {
  const e = events.find(e => e.type === 'EVMDeploy');
  return e?.attrs?.find(a => a.key === 'contract')?.value;
}
