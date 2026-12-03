// What this agent keeps: encrypting on the way in, decrypting on the way out. The API only ever
// sees ciphertext; every name, tag, note and byte is sealed here first.

import { open } from "node:fs/promises";
import { basename, extname } from "node:path";
import { idsNamed } from "./name-index.js";
import * as core from "./core.js";
import { UsageError } from "./errors.js";
import { uuidIn } from "./refs.js";

export const MAX_ITEM = 25 * 1024 * 1024;

/**
 * @typedef {{ agentKey: string, receivePrivate?: string, receivePublic?: string }} Keys
 * Items are files and notes. Secrets live in aSecret; an older item saved with kind "secret" reads as a file.
 * @typedef {{ name: string, kind: "file" | "note", type: string, size: number, sha256: string, tags: string[], note: string }} Meta
 * @typedef {{ item: any, meta: Meta | null, itemKey: Uint8Array | null }} Opened
 */

/** The keys saved with this agent's credentials. @param {any} saved @returns {Keys} */
export function keysOf(saved) {
  const keys = saved?.keys;
  if (!keys?.agent) throw new Error("This machine has the agent's token but not its key. Restore it with: afile connect --restore <file>");
  return { agentKey: keys.agent, receivePrivate: keys.receive_private, receivePublic: keys.receive_public };
}

/** New keys for a new agent: the storage key, and the pair receive links encrypt to. */
export async function newKeys() {
  const receive = await core.newReceiveKeys();
  return { agent: core.newKey(), receive_public: receive.public, receive_private: receive.private };
}

/**
 * This agent's keys, sealed to its person's recovery key and sent to aFile, when the person turned
 * agent recovery on and has no copy from this agent yet. Only their browser opens it. Returns the
 * new me view, or null when there was nothing to send.
 * @param {import("./api.js").Client} client @param {any} saved @param {any} me
 */
export async function shareKeys(client, saved, me) {
  if (!me?.linked?.person_key || me.linked.escrow || !saved?.keys?.agent) return null;
  return client.setEscrow(await core.sealToReceiveKey(me.linked.person_key, new TextEncoder().encode(JSON.stringify(saved.keys))));
}

/** A short, stable way to tell two keys apart. @param {string} key */
export async function keyFingerprint(key) {
  return (await core.sha256Hex(core.fromBase64url(key))).slice(0, 16).match(/.{4}/g)?.join("-") ?? "";
}

/** One item with its metadata decrypted, or null metadata when it does not decrypt. @param {any} item @param {Keys} keys @returns {Promise<Opened>} */
export async function opened(item, keys) {
  try {
    const itemKey = await core.itemKeyOf(item, keys);
    return { item, meta: kindOf(await core.openMeta(itemKey, item.meta)), itemKey };
  } catch {
    return { item, meta: null, itemKey: null };
  }
}

/** Metadata with a kind this CLI knows: a note stays a note, anything else is a file. @param {any} meta @returns {Meta} */
function kindOf(meta) {
  return meta && typeof meta === "object" && meta.kind !== "note" && meta.kind !== "file" ? { ...meta, kind: "file" } : meta;
}

/** The name to show for an item, even one that does not decrypt. @param {Opened} entry */
export const nameOf = (entry) => entry.meta?.name ?? "(does not decrypt with this key)";

/** Every item this agent has, decrypted, newest change first. @param {import("./api.js").Client} client @param {Keys} keys */
export async function everything(client, keys) {
  /** @type {Opened[]} */
  const all = [];
  let cursor;
  do {
    const page = await client.items(cursor, 200);
    all.push(...(await Promise.all(page.data.map((/** @type {any} */ item) => opened(item, keys)))));
    cursor = page.next_cursor;
  } while (cursor);
  return all;
}

/** @param {import("./api.js").Client} client @param {Keys} keys @param {string} name */
export function matchingIds(client, keys, name) {
  return idsNamed(client, keys.agentKey, name, () => everything(client, keys));
}

/**
 * The item a person named: an id, or an exact name.
 * @param {import("./api.js").Client} client @param {Keys} keys @param {string | undefined} ref
 */
export async function resolve(client, keys, ref) {
  if (!ref) throw new UsageError("Say which item: its name or id.");
  const id = uuidIn(ref);
  if (id && id === ref.toLowerCase()) return opened(await client.item(id), keys);
  const matches = await matchingIds(client, keys, ref);
  if (!matches.length) throw new UsageError(`No item named "${ref}". See them with: afile items`);
  if (matches.length > 1)
    throw new UsageError(`${matches.length} items are named "${ref}". Say which by id: ${matches.join(", ")}`);
  const entry = await opened(await client.item(matches[0]), keys);
  if (entry.meta?.name !== ref) throw new UsageError(`No item named "${ref}". See them with: afile items`);
  return entry;
}

/** Read a local file, refusing anything an item can't hold or a file that changes while read. @param {string} path */
export async function readLocal(path) {
  let handle;
  try {
    handle = await open(path, "r");
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    throw new UsageError(code === "ENOENT" ? `There is no file at ${path}.` : `Could not open ${path} (${code}).`);
  }
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new UsageError(`${path} is not a file.`);
    if (before.size > MAX_ITEM) throw new UsageError(`${path} is ${size(before.size)}. An item can be up to ${size(MAX_ITEM)}.`);
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (bytes.length !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error(`${path} changed while it was read. Save it again.`);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } finally {
    await handle.close();
  }
}

/** Text a person can read: valid UTF-8 with no NUL. @param {Uint8Array} bytes */
export function isText(bytes) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

const TYPES = /** @type {Record<string, string>} */ ({
  ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json", ".html": "text/html",
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".zip": "application/zip", ".gz": "application/gzip",
  ".tar": "application/x-tar", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".mov": "video/quicktime",
  ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".yaml": "application/yaml", ".yml": "application/yaml", ".js": "text/javascript", ".py": "text/x-python",
});

/** @param {string} name @param {Uint8Array} bytes */
export function mediaType(name, bytes) {
  return TYPES[extname(name).toLowerCase()] ?? (isText(bytes) ? "text/plain" : "application/octet-stream");
}

/** A name that is safe to show and to save under. @param {string} name */
export function checkName(name) {
  if (!name || name.length > 255 || name === "." || name === ".." || /[/\\\x00-\x1f\x7f]/.test(name))
    throw new UsageError(`"${name}" can't be an item name. Use up to 255 characters, without slashes.`);
  return name;
}

/** `512 B`, `1.2 KiB`, `3.4 MiB`. @param {number} bytes */
export function size(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")} ${units[unit]}`;
}

/**
 * A duration such as `30m`, `1h`, `7d` or `2w`, or a date, as the ISO time it ends.
 * @param {string} text @param {{ max?: number, what?: string }} [options]
 */
export function until(text, { max, what = "--expires" } = {}) {
  const match = /^(\d+)\s*(m|min|h|d|w)$/i.exec(text.trim());
  const unit = /** @type {Record<string, number>} */ ({ m: 60e3, min: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 });
  const at = match ? Date.now() + Number(match[1]) * unit[match[2].toLowerCase()] : Date.parse(text);
  if (!Number.isFinite(at) || at <= Date.now())
    throw new UsageError(`${what} takes a time from now, such as 1h, 7d or 2w, or a future date.`);
  if (max && at > Date.now() + max) throw new UsageError(`${what} can be at most ${Math.round(max / 86400e3)} days away.`);
  return new Date(at).toISOString();
}

/**
 * Seal and store a new item.
 * @param {import("./api.js").Client} client @param {Keys} keys
 * @param {{ name: string, kind: Meta["kind"], bytes: Uint8Array, type?: string, tags?: string[], note?: string, expiresAt?: string, key?: string }} input
 */
export async function saveItem(client, keys, { name, kind, bytes, type, tags = [], note = "", expiresAt, key }) {
  /** @type {Meta} */
  const meta = { name, kind, type: type ?? mediaType(name, bytes), size: bytes.length, sha256: await core.sha256Hex(bytes), tags, note };
  const sealed = await core.sealItem(keys.agentKey, meta, bytes);
  const item = await client.createItem(
    { wrap: sealed.wrap, wrapped_key: sealed.wrapped_key, meta: sealed.meta, ...(expiresAt ? { expires_at: expiresAt } : {}) },
    sealed.content,
    key,
  );
  return { item, meta };
}

/** The decrypted bytes of an item, checked against the fingerprint saved with them. @param {import("./api.js").Client} client @param {Opened} entry @param {number} [version] */
export async function readItem(client, entry, version) {
  if (!entry.itemKey || !entry.meta) throw new Error("This item does not decrypt with this agent's key.");
  let meta = entry.meta;
  let itemKey = entry.itemKey;
  if (version !== undefined && version !== entry.item.version) {
    const old = (await client.versions(entry.item.id)).data.find((/** @type {any} */ v) => v.version === version);
    if (!old) throw new UsageError(`Version ${version} is gone. See the versions kept with: afile show ${entry.item.id} --versions`);
    itemKey = /** @type {Uint8Array} */ (entry.itemKey);
    meta = await core.openMeta(itemKey, old.meta);
  }
  const bytes = await core.openContent(itemKey, await client.content(entry.item.id, version));
  if ((await core.sha256Hex(bytes)) !== meta.sha256) throw new Error("The contents do not match their saved fingerprint. Nothing was written.");
  return { bytes, meta };
}

/**
 * Save a new version: new contents, new metadata, or both. The item keeps its key.
 * @param {import("./api.js").Client} client @param {Opened} entry
 * @param {{ bytes?: Uint8Array, meta?: Partial<Meta>, expiresAt?: string | null, etag: string }} change
 */
export async function updateItem(client, entry, { bytes, meta: changes = {}, expiresAt, etag }) {
  if (!entry.itemKey || !entry.meta) throw new Error("This item does not decrypt with this agent's key.");
  /** @type {Meta} */
  const meta = { ...entry.meta, ...changes };
  /** @type {Record<string, unknown>} */
  const input = { wrap: entry.item.wrap, wrapped_key: entry.item.wrapped_key };
  let content;
  if (bytes) {
    meta.size = bytes.length;
    meta.sha256 = await core.sha256Hex(bytes);
    content = await core.sealContent(entry.itemKey, bytes);
  }
  input.meta = await core.sealMeta(entry.itemKey, meta);
  if (expiresAt !== undefined) input.expires_at = expiresAt;
  return { item: await client.updateItem(entry.item.id, input, content, etag), meta };
}

/**
 * A share link: a copy of the item under a fresh key, which goes after "#" and never to the server.
 * @param {import("./api.js").Client} client @param {Opened} entry
 * @param {{ expiresAt: string, maxUses?: number, key?: string }} options
 */
export async function shareItem(client, entry, { expiresAt, maxUses, key }) {
  const { bytes, meta } = await readItem(client, entry);
  const copy = await core.sealShare(meta, bytes);
  const link = await client.share(
    entry.item.id,
    { meta: copy.meta, expires_at: expiresAt, ...(maxUses ? { max_uses: maxUses } : {}) },
    copy.content,
    key,
  );
  return { link, url: `${link.url}#${copy.key}`, meta };
}

/** The id in a share or receive link, and what follows "#". @param {string} text */
export function parseLink(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const match = /^\/(s|r)\/([0-9a-f-]{36})$/i.exec(url.pathname);
  if (!match) return null;
  return { origin: url.origin, kind: match[1] === "s" ? "share" : "receive", id: match[2].toLowerCase(), fragment: url.hash.slice(1) };
}

/** Download and decrypt a share link, from any aFile server. @param {import("./api.js").Client} client @param {NonNullable<ReturnType<typeof parseLink>>} link */
export async function openSharedLink(client, link) {
  if (link.kind !== "share") throw new UsageError("That is a receive link: it takes files, it has none to download.");
  if (!link.fragment) throw new UsageError("This link is missing its key. Copy the whole link, including what follows #.");
  const info = await client.publicLink(link.origin, link.id);
  if (info.kind !== "share") throw new Error("The server says this is not a share link.");
  const sealed = await client.publicContent(link.origin, link.id);
  const { meta, content } = await core.openShare(link.fragment, info.meta, sealed);
  if (!content) throw new Error("The server sent no contents for this link.");
  if ((await core.sha256Hex(content)) !== meta.sha256) throw new Error("The download does not match its saved fingerprint. Nothing was written.");
  return { meta: /** @type {Meta} */ (meta), bytes: /** @type {Uint8Array} */ (content), expiresAt: info.expires_at };
}

/** A receive link, with this agent's receive-key fingerprint after "#". @param {import("./api.js").Client} client @param {Keys} keys @param {{ expiresAt: string, maxFiles?: number, maxSize?: number, key?: string }} options */
export async function receiveLink(client, keys, { expiresAt, maxFiles, maxSize, key }) {
  if (!keys.receivePublic) throw new Error("This agent has no receive key on this machine.");
  const link = await client.receiveLink(
    { expires_at: expiresAt, ...(maxFiles ? { max_files: maxFiles } : {}), ...(maxSize ? { max_size: maxSize } : {}) },
    key,
  );
  return { link, url: `${link.url}#${await core.fingerprint(keys.receivePublic)}` };
}

/** The name to save a downloaded item under in a folder. @param {string} name */
export const localName = (name) => basename(name.replace(/[/\\]/g, "_")) || "item";
