/**
 * Zero-dependency RFC 8439 ChaCha20-Poly1305 AEAD decryption.
 * Electron's Node runtime links BoringSSL (which omits `chacha20-poly1305` from
 * `node:crypto`'s `createDecipheriv`), so using a pure TypeScript RFC 8439
 * implementation keeps the plugin dependency-free and portable across both
 * standard Node.js (OpenSSL) and Electron Node runtimes (BoringSSL).
 */
import { timingSafeEqual } from 'node:crypto';

function rotl32(v: number, n: number): number {
  return ((v << n) | (v >>> (32 - n))) >>> 0;
}

function quarterRound(s: Uint32Array, a: number, b: number, c: number, d: number): void {
  s[a] = (s[a]! + s[b]!) >>> 0;
  s[d] = rotl32(s[d]! ^ s[a]!, 16);
  s[c] = (s[c]! + s[d]!) >>> 0;
  s[b] = rotl32(s[b]! ^ s[c]!, 12);
  s[a] = (s[a]! + s[b]!) >>> 0;
  s[d] = rotl32(s[d]! ^ s[a]!, 8);
  s[c] = (s[c]! + s[d]!) >>> 0;
  s[b] = rotl32(s[b]! ^ s[c]!, 7);
}

function readU32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset]! |
      (buf[offset + 1]! << 8) |
      (buf[offset + 2]! << 16) |
      (buf[offset + 3]! << 24)) >>>
    0
  );
}

function chacha20Block(key: Uint8Array, counter: number, nonce: Uint8Array): Uint8Array {
  const state = new Uint32Array(16);
  state[0] = 0x61707865;
  state[1] = 0x3320646e;
  state[2] = 0x79622d32;
  state[3] = 0x6b206574;
  for (let i = 0; i < 8; i++) state[4 + i] = readU32LE(key, i * 4);
  state[12] = counter >>> 0;
  state[13] = readU32LE(nonce, 0);
  state[14] = readU32LE(nonce, 4);
  state[15] = readU32LE(nonce, 8);

  const w = new Uint32Array(state);
  for (let i = 0; i < 10; i++) {
    quarterRound(w, 0, 4, 8, 12);
    quarterRound(w, 1, 5, 9, 13);
    quarterRound(w, 2, 6, 10, 14);
    quarterRound(w, 3, 7, 11, 15);
    quarterRound(w, 0, 5, 10, 15);
    quarterRound(w, 1, 6, 11, 12);
    quarterRound(w, 2, 7, 8, 13);
    quarterRound(w, 3, 4, 9, 14);
  }

  const out = new Uint8Array(64);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) {
    view.setUint32(i * 4, (w[i]! + state[i]!) >>> 0, true);
  }
  return out;
}

function chacha20Xor(
  key: Uint8Array,
  initialCounter: number,
  nonce: Uint8Array,
  input: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(input.length);
  let counter = initialCounter >>> 0;
  for (let offset = 0; offset < input.length; offset += 64) {
    const block = chacha20Block(key, counter++, nonce);
    const len = Math.min(64, input.length - offset);
    for (let i = 0; i < len; i++) {
      out[offset + i] = input[offset + i]! ^ block[i]!;
    }
  }
  return out;
}

const POLY_P = (1n << 130n) - 5n;
const POLY_CLAMP = 0x0ffffffc0ffffffc0ffffffc0fffffffn;

function bytesToBigIntLE(bytes: Uint8Array, start = 0, end = bytes.length): bigint {
  let n = 0n;
  for (let i = end - 1; i >= start; i--) {
    n = (n << 8n) | BigInt(bytes[i]!);
  }
  return n;
}

function poly1305Mac(oneTimeKey: Uint8Array, msg: Uint8Array): Uint8Array {
  const r = bytesToBigIntLE(oneTimeKey, 0, 16) & POLY_CLAMP;
  const s = bytesToBigIntLE(oneTimeKey, 16, 32);
  let acc = 0n;

  for (let offset = 0; offset < msg.length; offset += 16) {
    const end = Math.min(msg.length, offset + 16);
    const len = end - offset;
    const n = bytesToBigIntLE(msg, offset, end) + (1n << BigInt(len * 8));
    acc = ((acc + n) * r) % POLY_P;
  }

  acc = (acc + s) & ((1n << 128n) - 1n);
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    tag[i] = Number((acc >> BigInt(i * 8)) & 0xffn);
  }
  return tag;
}

function pad16(len: number): number {
  const rem = len % 16;
  return rem === 0 ? 0 : 16 - rem;
}

/** Open RFC 8439 ChaCha20-Poly1305 AEAD `ciphertext || tag(16B)` and return plaintext. */
export function openChaCha20Poly1305(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  ciphertextWithTag: Uint8Array,
): Buffer {
  if (key.length !== 32) throw new Error('ChaCha20-Poly1305 requires a 32-byte key');
  if (nonce.length !== 12) throw new Error('ChaCha20-Poly1305 requires a 12-byte nonce');
  if (ciphertextWithTag.length < 16) throw new Error('Archive chunk truncated');

  const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);

  const otk = chacha20Block(key, 0, nonce).subarray(0, 32);
  const macLen = aad.length + pad16(aad.length) + ciphertext.length + pad16(ciphertext.length) + 16;
  const macData = new Uint8Array(macLen);
  let pos = 0;
  macData.set(aad, pos);
  pos += aad.length + pad16(aad.length);
  macData.set(ciphertext, pos);
  pos += ciphertext.length + pad16(ciphertext.length);
  const view = new DataView(macData.buffer);
  view.setBigUint64(pos, BigInt(aad.length), true);
  view.setBigUint64(pos + 8, BigInt(ciphertext.length), true);

  const expectedTag = poly1305Mac(otk, macData);
  if (!timingSafeEqual(expectedTag, tag)) {
    throw new Error('Archive chunk authentication failed');
  }

  const plain = chacha20Xor(key, 1, nonce, ciphertext);
  return Buffer.from(plain.buffer, plain.byteOffset, plain.byteLength);
}
