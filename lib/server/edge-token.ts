import { createHash } from 'node:crypto';

const WINDOWS_EPOCH_SECONDS = 11_644_473_600;
const TICKS_PER_SECOND = 10_000_000;
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const SEC_MS_GEC_VERSION = '2-143.0.3650.75';

// The v2 digest begins with the 57-byte Microsoft copyright prefix used by
// the public protocol implementation. These words are little-endian bytes.
const PREFIX_WORDS = [
  0x79706f43, 0x68676972, 0x43282074, 0x694d2029, 0x736f7263, 0x2074666f, 0x70726f43, 0x7461726f,
  0x2e6e6f69, 0x6c6c4120, 0x67697220, 0x20737468, 0x65736572, 0x64657672, 0x0000002e,
];

export type SecMsGecParts = { sha256: string; cs64: string; token: string; version: string };

function rotate16(value: number): number {
  return ((value << 16) | (value >>> 16)) >>> 0;
}

function toLittleEndianWords(data: Buffer): number[] {
  const padded = Buffer.alloc(Math.ceil(data.length / 8) * 8);
  data.copy(padded);
  const words: number[] = [];
  for (let offset = 0; offset < padded.length; offset += 4) words.push(padded.readUInt32LE(offset));
  return words;
}

function computeCs64(words: number[], keyA: number, keyB: number): string {
  let swapLast = 0;
  let swapAccumulator = 0;
  let state = 0;
  let reversibleAccumulator = 0;

  for (let index = 0; index < words.length; index += 2) {
    const x = words[index];
    const y = words[index + 1];
    let mixed = rotate16((Math.imul(rotate16(x), 0xef0569fb) + Math.imul(x, keyA)) >>> 0);
    let q = Math.imul(mixed, 0x76f50f34) >>> 0;
    swapAccumulator = (swapAccumulator + Math.imul(rotate16(q), 0xc3efea97) + q) >>> 0;

    mixed = rotate16((Math.imul(rotate16(y), 0xc31713db) + Math.imul(y, keyB)) >>> 0);
    q = Math.imul(mixed, 0x1881ce3c) >>> 0;
    swapLast = (Math.imul(rotate16(q), 0x35bd1ec9) + q) >>> 0;
    swapAccumulator = (swapAccumulator + swapLast) >>> 0;

    state = Math.imul((state + x) >>> 0, keyA) >>> 0;
    for (const coefficient of [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83]) {
      state = Math.imul(rotate16(state), coefficient) >>> 0;
    }
    reversibleAccumulator = (reversibleAccumulator + state) >>> 0;

    let tail = Math.imul((y + state) >>> 0, keyB) >>> 0;
    tail = Math.imul(rotate16(tail), 0xa27416f5) >>> 0;
    tail = rotate16(Math.imul(rotate16(tail), 0xd38396ff) >>> 0);
    state = Math.imul(rotate16(Math.imul(tail, 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0;
    reversibleAccumulator = (reversibleAccumulator + state) >>> 0;
  }

  const output = Buffer.alloc(8);
  output.writeUInt32LE((swapLast ^ state) >>> 0, 0);
  output.writeUInt32LE((swapAccumulator ^ reversibleAccumulator) >>> 0, 4);
  return output.toString('hex').toUpperCase();
}

export function generateSecMsGecV2Parts(unixTimestamp: number): SecMsGecParts {
  if (!Number.isFinite(unixTimestamp)) throw new TypeError('Invalid Edge TTS timestamp.');

  let windowsSeconds = unixTimestamp + WINDOWS_EPOCH_SECONDS;
  windowsSeconds -= windowsSeconds % 300;
  const ticks = windowsSeconds * TICKS_PER_SECOND;
  const suffix = Buffer.from(`${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`, 'ascii');
  const prefixWords = Buffer.alloc(PREFIX_WORDS.length * 4);
  PREFIX_WORDS.forEach((word, index) => prefixWords.writeUInt32LE(word, index * 4));
  const prefix = prefixWords.subarray(0, 57);
  const data = Buffer.concat([prefix, suffix]);
  const digest = createHash('sha256').update(data).digest();
  const keyA = (digest.readUInt32LE(0) | 1) >>> 0;
  const keyB = (digest.readUInt32LE(4) | 1) >>> 0;
  const sha256 = digest.toString('hex').toUpperCase();
  const cs64 = computeCs64(toLittleEndianWords(data), keyA, keyB);
  return { sha256, cs64, token: `${cs64}-${sha256}`, version: SEC_MS_GEC_VERSION };
}

export function generateSecMsGecV2(unixTimestamp = Date.now() / 1000): SecMsGecParts {
  return generateSecMsGecV2Parts(unixTimestamp);
}
