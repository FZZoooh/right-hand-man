// Inline base64 images are the one payload that can swallow a whole tool result: a single
// screenshot-sized data URL is worth more characters than an entire article, and it is unreadable
// to the model anyway. Extracted text therefore swaps every `data:image/…;base64,…` for a short
// content-addressed reference (`base64_encoded_image://<hash>`) and moves the bytes into
// data/images/<hash>; the view_image tool turns a reference (or a local path, or an http(s) URL)
// back into a real image the model can look at.
//
// Images that are referenced by URL (http(s), file:, a path) are left exactly as they are: the
// reference is already small, and the tool can resolve it directly.
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './settings.mjs';

/** Scheme of a reference produced by replaceInlineImages(); parsed by tools.mjs view_image */
export const IMAGE_REF_SCHEME = 'base64_encoded_image://';
/** One image may not exceed this. Anything larger stays inline: a reference to a missing file is worse. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** References never expire on their own, so the store as a whole is capped (oldest images go first). */
const STORE_MAX_BYTES = 256 * 1024 * 1024;
/** A reference is 32 hex chars of SHA-256, which also keeps it a safe file name (no traversal). */
const HASH_RE = /^[a-f0-9]{32}$/;
const TMP_SUFFIX = /\.tmp-\d+$/;

export const imagesDir = join(dataDir, 'images');

// data:image/<subtype>;base64,<payload> — the payload may be wrapped over several lines.
const DATA_URL = /data:image\/([a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)/gi;

/**
 * Replaces every inline base64 image in extracted text with its reference.
 *
 * The hash is taken over the base64 payload with whitespace removed, so the same picture produces
 * the same reference whether or not the source wrapped the base64 at 76 columns. When the bytes
 * cannot be stored the data URL is left untouched rather than becoming an unresolvable reference.
 *
 * @param {string} text
 * @param {{ maxBytes?: number, maxImages?: number }} [options]
 * @returns {string} the same text with inline images replaced
 */
export function replaceInlineImages(text, { maxBytes = MAX_IMAGE_BYTES, maxImages = 50 } = {}) {
  // Cheap guard: extracted text without a data URL never pays for the regex scan.
  if (typeof text !== 'string' || !text.includes(';base64,')) return text;

  let out = '';
  let last = 0;
  let replaced = 0;
  DATA_URL.lastIndex = 0;
  for (let match = DATA_URL.exec(text); match; match = DATA_URL.exec(text)) {
    if (replaced >= maxImages) break;
    const payload = match[2];
    // The character class swallows the whitespace that follows the payload, but that whitespace is
    // the source's own formatting (a newline before `)`, the space before `"`), so keep it in place.
    const trailing = /\s+$/.exec(payload)?.[0] ?? '';
    const core = payload.slice(0, payload.length - trailing.length).replace(/\s+/g, '');
    if (!core) continue;

    const buf = Buffer.from(core, 'base64');
    if (!buf.length || buf.length > maxBytes) continue;

    const hash = createHash('sha256').update(core).digest('hex').slice(0, 32);
    if (!storeBytes(buf, hash)) continue;

    out += text.slice(last, match.index) + IMAGE_REF_SCHEME + hash + trailing;
    last = match.index + match[0].length;
    replaced += 1;
  }
  return last === 0 ? text : out + text.slice(last);
}

/** Bytes behind a reference, or null when the hash is malformed or the image has been evicted. */
export function storedImageBytes(hash) {
  // Hashes are emitted lowercase; accept any casing so a model that uppercases a reference still works.
  const name = String(hash ?? '').trim().toLowerCase();
  if (!HASH_RE.test(name)) return null;
  try {
    const buf = readFileSync(join(imagesDir, name));
    return buf.length ? buf : null;
  } catch {
    return null;
  }
}

/** Image type from the magic bytes; null for anything that is not one of the four viewable formats. */
export function sniffImageMime(buf) {
  if (!buf?.length) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/**
 * Store a raw image buffer (PNG/JPEG/WebP/GIF) in the content-addressed image store and return
 * its `base64_encoded_image://<hash>` reference, or null when invalid/oversized/unwritable.
 */
export function storeImageBuffer(buf, { maxBytes = MAX_IMAGE_BYTES } = {}) {
  if (!buf?.length || buf.length > maxBytes) return null;
  const buffer = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (!sniffImageMime(buffer)) return null;
  // Match replaceInlineImages() hashing: SHA-256 over the canonical base64 representation.
  const hash = createHash('sha256').update(buffer.toString('base64')).digest('hex').slice(0, 32);
  return storeBytes(buffer, hash) ? `${IMAGE_REF_SCHEME}${hash}` : null;
}

/** Content-addressed write (temp file + rename, like saveShot); false when the bytes were not stored. */
function storeBytes(buf, hash) {
  const target = join(imagesDir, hash);
  try {
    if (existsSync(target)) return true;
    mkdirSync(imagesDir, { recursive: true });
    const tmp = `${target}.tmp-${process.pid}`;
    writeFileSync(tmp, buf, { mode: 0o600 });
    renameSync(tmp, target);
    return true;
  } catch (err) {
    try {
      unlinkSync(`${target}.tmp-${process.pid}`);
    } catch {
      /* nothing was written */
    }
    // No logger here on purpose: log.mjs imports db.mjs, and db.mjs is far too heavy to pull into a
    // text filter. The caller keeps the data URL inline when this fails, so nothing is lost silently.
    console.error(`[pageask] image store failed for ${hash}:`, err?.message ?? err);
    return false;
  }
}

/**
 * Startup / budget sweep. Old images lose only their reference target: the extracted text keeps the
 * (now dangling) reference, so view_image has to say "no longer stored" instead of throwing.
 * @returns {number} removed files
 */
export function pruneImageStore({ maxBytes = STORE_MAX_BYTES } = {}) {
  let names;
  try {
    names = readdirSync(imagesDir);
  } catch {
    return 0;
  }
  const entries = [];
  for (const name of names) {
    try {
      const st = statSync(join(imagesDir, name));
      entries.push({ name, size: st.size, at: st.mtimeMs });
    } catch {
      /* the file vanished between readdir and stat */
    }
  }
  // Newest first: spend the budget on what the current conversation is most likely to reference.
  entries.sort((a, b) => b.at - a.at);

  let total = 0;
  let removed = 0;
  for (const entry of entries) {
    // A crashed write leaves a temp file behind; it is never a valid reference.
    const staleTmp = TMP_SUFFIX.test(entry.name);
    total += entry.size;
    if (!staleTmp && total <= maxBytes) continue;
    try {
      unlinkSync(join(imagesDir, entry.name));
      removed += 1;
    } catch {
      /* already gone */
    }
  }
  return removed;
}
