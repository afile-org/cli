// Local names are encrypted with a key derived from this agent's storage key.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * @typedef {{name:string, id:string, expires:number|null}} IndexEntry
 * @typedef {{agent:string, revision:number, now:number}} Revision
 * @param {import("./api.js").Client} client
 * @param {string} agentKey
 * @param {string} name
 * @param {() => Promise<Array<{item:any, meta:{name:string}|null}>>} list
 * @returns {Promise<string[]>}
 */
export async function idsNamed(client, agentKey, name, list) {
  const entries = async () => (await list()).flatMap(({ item, meta }) =>
    meta ? [{ id: item.id, name: meta.name, expires: item.expires_at ? Date.parse(item.expires_at) : null }] : []);
  const matching = (/** @type {IndexEntry[]} */ rows, /** @type {number} */ now) =>
    rows.filter((row) => row.name === name && (row.expires === null || row.expires > now)).map((row) => row.id);
  const root = client.indexRoot;
  if (!root) return matching(await entries(), -Infinity);
  const state = await client.itemsRevision();
  // Older self-hosted servers return a regular page here.
  if (!Number.isSafeInteger(state.revision) || typeof state.agent !== "string") return matching(await entries(), -Infinity);
  const key = createHmac("sha256", Buffer.from(agentKey, "base64url")).update(JSON.stringify(["item names v1", client.origin, state.agent])).digest();
  const file = join(root, createHmac("sha256", key).update("filename").digest("hex"));
  try {
    const bytes = await readFile(file);
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    const saved = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"));
    if (saved.revision === state.revision) return matching(saved.rows, state.now);
  } catch {
    // A missing or unreadable index is rebuilt from the authenticated API.
  }
  const rows = await entries();
  const end = await client.itemsRevision();
  if (end.revision === state.revision && end.agent === state.agent) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const bytes = Buffer.concat([cipher.update(JSON.stringify({ revision: state.revision, rows }), "utf8"), cipher.final()]);
    const temp = file + "." + randomBytes(12).toString("hex");
    try {
      await mkdir(root, { recursive: true, mode: 0o700 });
      await writeFile(temp, Buffer.concat([iv, cipher.getAuthTag(), bytes]), { flag: "wx", mode: 0o600 });
      await rename(temp, file);
    } catch {
      await unlink(temp).catch(() => {});
    }
  }
  return matching(end.revision === state.revision && end.agent === state.agent ? rows : await entries(), end.now);
}
