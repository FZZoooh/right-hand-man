/**
 * Front-end twin of server/images.mjs. The page card previews the extracted Markdown and can copy
 * it; one inline `data:image/…;base64,…` is worth more characters than the entire article, so both
 * show the same `base64_encoded_image://<hash>` reference that read_page returns to the model.
 *
 * Display only: this side stores nothing (view_image resolves references on the backend). The regex,
 * the size caps and the digest must stay identical to server/images.mjs — the hash *is* the
 * reference — so scripts/test-image-ref.mjs compares both implementations on the same corpus.
 */

export const IMAGE_REF_SCHEME = 'base64_encoded_image://';

// Same caps as the backend: beyond them the payload stays inline on both sides.
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 50;

// data:image/<subtype>;base64,<payload> — the payload may be wrapped over several lines.
const DATA_URL = /data:image\/([a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)/gi;

// First 32 bits of the fractional parts of the cube roots of the first 64 primes.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * SHA-256 of a string or byte array as lowercase hex. WebCrypto only offers this asynchronously, and
 * the card has to render the references in one pass (rendering the raw base64 first would both flash
 * megabytes and jank), so the digest is computed synchronously; the regression test checks it against
 * node:crypto.
 */
export function sha256Hex(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const length = bytes.length;
  // Message + 0x80 + the 64-bit bit length, rounded up to a whole 512-bit block.
  const padded = new Uint8Array(((((length + 8) >> 6) + 1) << 6));
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((length * 8) / 0x100000000));
  view.setUint32(padded.length - 4, (length * 8) >>> 0);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((word) => word.toString(16).padStart(8, '0')).join('');
}

/**
 * Replaces every inline base64 image in extracted text with its reference, exactly like the backend
 * does with the text it serves as read_page: the same payload always yields the same reference, so a
 * reference copied out of the card opens the right image.
 *
 * @param {string} text
 * @param {{ maxBytes?: number, maxImages?: number }} [options]
 * @returns {string} the same text with inline images replaced
 */
export function replaceInlineImages(text, { maxBytes = MAX_IMAGE_BYTES, maxImages = MAX_IMAGES } = {}) {
  // Cheap guard: extracted text without a data URL never pays for the regex scan.
  if (typeof text !== 'string' || !text.includes(';base64,')) return text;

  let out = '';
  let last = 0;
  let replaced = 0;
  DATA_URL.lastIndex = 0;
  for (let match = DATA_URL.exec(text); match; match = DATA_URL.exec(text)) {
    if (replaced >= maxImages) break;
    const payload = match[2];
    // The character class swallows the whitespace after the payload, which is the source's own
    // formatting (a newline before `)`, the space before `"`); keep it where it was.
    const trailing = /\s+$/.exec(payload)?.[0] ?? '';
    const core = payload.slice(0, payload.length - trailing.length).replace(/\s+/g, '');
    if (!core) continue;

    // Only the size cap needs the byte count; a malformed payload falls back to the arithmetic
    // length so this side keeps the same verdict as Buffer.from on the backend.
    let size;
    try {
      size = atob(core).length;
    } catch {
      size = Math.floor((core.length * 3) / 4) - (core.endsWith('==') ? 2 : core.endsWith('=') ? 1 : 0);
    }
    if (!size || size > maxBytes) continue;

    out += text.slice(last, match.index) + IMAGE_REF_SCHEME + sha256Hex(core).slice(0, 32) + trailing;
    last = match.index + match[0].length;
    replaced += 1;
  }
  return last === 0 ? text : out + text.slice(last);
}
