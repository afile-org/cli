// Your person's vault: the owner-approved link to it, and the asks your person decides in their
// own app. This agent never reads the person's details; it reads receipts.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as core from "./core.js";
import { NotLinked, UsageError } from "./errors.js";

/** Where the link to one vault is kept: its own file, so renewals can lock it. @param {string} dir @param {string} origin */
export function linkFile(dir, origin) {
  const url = new URL(origin);
  return join(dir, "vault", `${url.hostname.replace(/[^A-Za-z0-9.-]/g, "_")}${url.port ? `_${url.port}` : ""}.json`);
}

/** The origin of a vault, refusing anything that is not one. @param {string} value */
export function vaultOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError(`"${value}" is not a vault address. Give its https:// origin, such as https://vault.example.`);
  }
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username)
    throw new UsageError(`Give the vault's https:// origin with no path, such as ${url.protocol === "https:" ? url.origin : "https://vault.example"}.`);
  return url.origin;
}

/**
 * Pair with the person's vault: they review this agent there and choose how long it may ask.
 * @param {{ origin: string, file: string, name?: string, client?: string, callback?: string, show: (url: string) => void, fetch: typeof fetch }} options
 */
export async function pair({ origin, file, name, client, callback, show, fetch: send }) {
  const previous = await core.readCredential(file, origin);
  if (previous && (previous.expiresAt === undefined || previous.expiresAt > Date.now())) return { grant: previous, already: true };
  await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
  const grant = await core.login(origin, {
    name,
    file,
    clientId: client,
    redirectUri: callback,
    showURL: show,
    fetcher: send,
  });
  await core.saveCredential(file, grant, previous);
  return { grant, already: false };
}

/** The live link, renewed when due, and a client for asks. @param {string} origin @param {string} file @param {typeof fetch} send */
export async function session(origin, file, send) {
  const stored = await core.usableCredential(file, origin);
  if (!stored) throw new NotLinked();
  if (stored.expiresAt !== undefined && stored.expiresAt <= Date.now())
    throw new NotLinked("The link to your person's vault has expired. Link again with: avault link");
  return { stored, vault: await core.connectVault(origin, { accessToken: stored.accessToken, fetcher: send }) };
}

/** End the link at the vault, then forget it here. @param {string} origin @param {string} file @param {typeof fetch} send */
export async function unpair(origin, file, send) {
  const stored = await core.usableCredential(file, origin);
  if (!stored) return { state: "not_linked" };
  const vault = await core.connectVault(origin, { accessToken: stored.accessToken, fetcher: send });
  try {
    await vault.disconnect(stored.connectionId);
  } catch (error) {
    if (!(error instanceof core.VaultError) || error.status !== 401 || error.code !== "invalid_token") throw error;
    const cleared = await core.clearDisconnectedCredential(file, stored, { requireSameToken: true });
    if (!cleared) throw new Error("The link changed while ending it. Check it with avault me before trying again.");
    return { state: "credential_removed", provider_status: "unconfirmed" };
  }
  await core.clearDisconnectedCredential(file, stored);
  return { state: "disconnected" };
}

// Asks this agent started, so `asks` can list them: the API reads one ask at a time.

/** @typedef {{ id: string, what: string, operation: string, recipient?: string, order_id?: string, review_url?: string, created_at: string, expires_at?: string, state?: string }} Ask */

/** @param {string} file @returns {Promise<Record<string, Ask[]>>} */
async function readAsks(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return {};
    throw new Error(`Could not read ${file}. Fix or delete it, then try again.`);
  }
}

/** @param {string} file @param {string} origin */
export async function asksAt(file, origin) {
  return (await readAsks(file))[origin] ?? [];
}

/** Remember an ask, newest first, keeping the 200 most recent. @param {string} file @param {string} origin @param {Ask} ask */
export async function rememberAsk(file, origin, ask) {
  const all = await readAsks(file);
  all[origin] = [ask, ...(all[origin] ?? []).filter((known) => known.id !== ask.id)].slice(0, 200);
  await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

/** What the receipt check needs to know about an ask. @param {Ask | undefined} ask */
export function expected(ask) {
  if (!ask) return undefined;
  return { operation: ask.operation, ...(ask.order_id ? { orderId: ask.order_id } : {}) };
}

const DONE = new Set(["confirmed", "declined", "canceled", "expired", "failed", "outcome_unknown"]);
export const finished = (/** @type {string} */ state) => DONE.has(state);

/**
 * Check an ask until it is decided or expires.
 * @param {() => Promise<any>} check @param {{ every?: number, until?: number, sleep?: (ms: number) => Promise<void> }} [options]
 */
export async function waitFor(check, { every = 3000, until = Date.now() + 15 * 60e3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (;;) {
    const state = await check();
    if (finished(state.state) || Date.now() >= until) return state;
    await sleep(every);
  }
}

/** What an ask's state means, in a sentence. @param {any} view @param {Ask | undefined} ask */
export function describe(view, ask) {
  const result = view.result ?? {};
  switch (view.state) {
    case "awaiting_owner":
      return "Waiting for your person.";
    case "authorized":
    case "dispatch_committed":
      return "Approved. Waiting for the recipient.";
    case "confirmed":
      if (result.delivery_address_status === "accepted") return `${ask?.recipient ?? "The recipient"} accepted the address for order ${result.order_id}.`;
      if (result.order_status) return `Order ${result.order_id}: ${String(result.order_status).replaceAll("_", " ")}.`;
      if (result.owner_status === "ready") return "Your person finished setting up their details.";
      if (result.detail_status === "saved") return "Your person saved it in their vault.";
      return "Done.";
    case "declined":
      return "Your person declined.";
    case "canceled":
      return "Canceled.";
    case "expired":
      return "It expired before your person decided.";
    case "failed":
      return "It did not go through.";
    case "outcome_unknown":
      return "The recipient's answer is unknown. Your person can check it in their app.";
    default:
      return String(view.state);
  }
}

/** The kinds of detail an ask can be about, beyond the saved detail types. */
export const ASK_FORMS = ["address", "order-status", "setup", "form", "payment_method"];

/**
 * Start an ask at the vault, tracked by id.
 * @param {any} vault @param {string} what @param {{ to?: string, order?: string, reference?: string, key?: string }} opts
 */
export async function startAsk(vault, what, opts) {
  const idempotencyKey = opts.key ?? randomUUID();
  if (what === "address") {
    if (!opts.to || !opts.order) throw new UsageError("Say where and which order: avault ask address --to <recipient> --order <id>");
    return {
      view: await vault.requestAddress({ recipient: opts.to, orderId: opts.order, reference: opts.reference, idempotencyKey }),
      ask: { what, operation: "orders.set_delivery_address", recipient: opts.to, order_id: opts.order },
    };
  }
  if (what === "order-status") {
    if (!opts.to || !opts.order) throw new UsageError("Say where and which order: avault ask order-status --to <recipient> --order <id>");
    return {
      view: await vault.requestOrderStatus({ recipient: opts.to, orderId: opts.order, idempotencyKey }),
      ask: { what, operation: "orders.get_status", recipient: opts.to, order_id: opts.order },
    };
  }
  if (opts.to || opts.order || opts.reference) throw new UsageError("--to, --order and --reference go with ask address or ask order-status.");
  if (what === "setup") return { view: await vault.requestSetup({ idempotencyKey }), ask: { what, operation: "vault.request_setup" } };
  return {
    view: await vault.requestSave({ detailType: what, idempotencyKey }),
    ask: { what, operation: what === "payment_method" ? "payments.save_method" : "vault.save_detail" },
  };
}

/** A public link for the person, which needs no link and is not tracked. @param {string} origin @param {string} what @param {typeof fetch} send */
export async function publicLink(origin, what, send) {
  const options = { fetcher: send };
  if (what === "form") return (await core.privateWebsiteFormLink(origin, options)).private_form_url;
  if (what === "setup") {
    const { owner_setup_url } = await core.privateOwnerSetupLink(origin, options);
    if (!owner_setup_url) throw new Error("This vault has no public setup link. Ask your person how they want to connect.");
    return owner_setup_url;
  }
  if (what === "address" || what === "order-status") throw new UsageError(`ask ${what} needs a linked vault, so your person can approve it. Link first: avault link`);
  return core.privateSaveLink(origin, what, options);
}
