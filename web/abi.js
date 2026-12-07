// ABI encoding for the argument types this page supports.
import { evmAddress } from './chain.js';

const word = n => BigInt.asUintN(256, n).toString(16).padStart(64, '0');
const isDynamic = t => t === 'string' || t === 'bytes';
export const isStatic = t => /^(u?int\d+|bytes\d+|address|bool)$/.test(t);
export const canEncode = inputs => inputs.every(i => isStatic(i.type) || isDynamic(i.type));
export const allStatic = inputs => inputs.every(i => isStatic(i.type));

// clean validates one value and returns it in the form the realm expects.
export async function clean(type, raw) {
  const v = type === 'string' ? raw : raw.trim();
  const bad = new Error(`"${raw}" is not a valid ${type}`);
  let m;
  if ((m = /^(u?)int(\d+)$/.exec(type))) {
    if (!(m[1] ? /^\d+$/ : /^-?\d+$/).test(v)) throw bad;
    const n = BigInt(v), bits = Number(m[2]);
    if ((m[1] ? BigInt.asUintN(bits, n) : BigInt.asIntN(bits, n)) !== n) throw bad;
    return n.toString();
  }
  if (type === 'bool') {
    if (v !== 'true' && v !== 'false') throw bad;
    return v;
  }
  if (type === 'address') {
    if (/^g1[0-9a-z]{38}$/.test(v)) return evmAddress(v);
    if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw bad;
    return v.toLowerCase();
  }
  if (type === 'string') return v;
  const size = /^bytes(\d*)$/.exec(type)?.[1];
  if (size === undefined || !/^0x([0-9a-fA-F]{2})*$/.test(v)) throw bad;
  if (size && v.length !== 2 + 2 * Number(size)) throw bad;
  return v.toLowerCase();
}

// encode takes cleaned values and returns hex without 0x.
export function encode(types, values) {
  let head = '', tail = '';
  types.forEach((t, i) => {
    const v = values[i];
    if (isDynamic(t)) {
      const hex = t === 'bytes' ? v.slice(2) : [...new TextEncoder().encode(v)].map(b => b.toString(16).padStart(2, '0')).join('');
      head += word(BigInt(types.length * 32 + tail.length / 2));
      tail += word(BigInt(hex.length / 2)) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
    } else if (t.startsWith('bytes')) head += v.slice(2).padEnd(64, '0');
    else if (t === 'bool') head += word(v === 'true' ? 1n : 0n);
    else head += word(BigInt(v));
  });
  return head + tail;
}
