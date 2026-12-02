import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { main } from "../src/main.js";

export const API = "https://server.test";

/**
 * aFile's storage API in memory, as spec/0.2/agent-storage.md describes it. The CLI tests run
 * against this; test/provider.test.js runs the same flows against the real server.
 */
export function fakeApi({ quota = 1024 * 1024 * 1024, maxItem = 25 * 1024 * 1024, personLink = false } = {}) {
  const agents = new Map();
  // With personLink, it links people as api.afile.sh does: by a code they approve at afile.sh.
  // `person` is what they do there: decide on the agent's code the next time it checks, and turn
  // on agent recovery with a public key. failEscrow makes PUT /v1/me/escrow answer 500.
  const person = { decision: /** @type {string | null} */ (null), recoveryKey: /** @type {string | null} */ (null), failEscrow: false };
  const codes = new Map();
  let escrowWanted = false;
  const items = new Map();
  const links = new Map();
  const writes = new Map();
  const iso = (ms) => new Date(ms).toISOString();
  const etag = () => `"${randomUUID().slice(0, 8)}"`;
  const problem = (status, code) => new Response(JSON.stringify({ error: code, status, code }), { status, headers: { "content-type": "application/json" } });
  const json = (status, value, headers = {}) =>
    new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...(escrowWanted ? { "afile-escrow": "wanted" } : {}), ...headers } });
  const used = (agent) =>
    [...items.values()].filter((i) => i.agent === agent).reduce((n, i) => n + i.content.length + i.versions.reduce((m, v) => m + v.content.length, 0), 0) +
    [...links.values()].filter((l) => l.agent === agent && l.content).reduce((n, l) => n + l.content.length, 0);
  const linkState = (l) => (l.closed ? "closed" : Date.parse(l.expires_at) <= Date.now() ? "expired" : l.max_uses && l.uses >= l.max_uses ? "used" : "open");
  const itemView = (i) => ({
    id: i.id, version: i.version, etag: i.etag, wrap: i.wrap, wrapped_key: i.wrapped_key, meta: i.meta, size: i.content.length,
    received: i.received, created_at: i.created_at, updated_at: i.updated_at, expires_at: i.expires_at ?? null,
    links_open: [...links.values()].filter((l) => l.item === i.id && linkState(l) === "open").length,
  });
  const linkView = (l) => ({
    id: l.id, kind: l.kind, item: l.item ?? null, url: `${API}/${l.kind === "share" ? "s" : "r"}/${l.id}`, state: linkState(l),
    created_at: l.created_at, expires_at: l.expires_at, max_uses: l.max_uses ?? null, uses: l.uses,
    ...(l.kind === "receive" ? { max_files: l.max_files, max_size: l.max_size } : { size: l.content?.length ?? 0 }),
  });
  const meView = (a) => ({
    agent_id: a.id, created_at: a.created_at, quota_bytes: quota, used_bytes: used(a.id), max_item_bytes: maxItem,
    items: [...items.values()].filter((i) => i.agent === a.id).length,
    links_open: [...links.values()].filter((l) => l.agent === a.id && linkState(l) === "open").length,
    receive_key: a.receive_key ?? null,
    linked: a.owner ? { server: "https://afile.sh", connection_id: null, person_key: person.recoveryKey, escrow: !!a.escrow, linked_at: a.linked_at } : null,
  });
  const asks = new Map();
  const askView = (a) =>
    a.state === "awaiting_owner"
      ? { request_id: a.id, state: a.state, expires_at: a.expires_at, review_url: `${API}/review/${a.id}` }
      : a.state === "confirmed"
        ? { request_id: a.id, state: a.state, result: a.operation === "details.save" ? { detail_status: "saved" } : { owner_status: "ready" }, receipt_id: "receipt" }
        : { request_id: a.id, state: a.state };
  const codeView = (c) => ({ code: c.code, url: `https://afile.sh/link/${c.code}`, state: c.state, expires_at: c.expires_at });
  const decoded = (b64) => Buffer.from(b64 ?? "", "base64url");
  const requests = [];

  /** @type {typeof fetch} */
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    const framed = headers.get("content-type") === "application/afile-item";
    let body;
    if (framed) {
      const bytes = /** @type {Uint8Array} */ (init.body);
      const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
      body = { ...JSON.parse(Buffer.from(bytes.subarray(4, 4 + length)).toString("utf8")), content: Buffer.from(bytes.subarray(4 + length)).toString("base64url") };
    } else body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, path: url.pathname, headers, body });
    const path = url.pathname;
    escrowWanted = false;
    if (path === "/.well-known/afile")
      return json(200, {
        versions: ["0.2"], profiles: ["agent-http", "private-save-link", "agent-storage", "share-link", "receive-link", ...(personLink ? ["person-link"] : [])],
        operations: ["details.save"], api_base: `${API}/v1`, save_detail_types: ["postal_address", "email", "phone", "document"],
        ...(personLink ? { link_url: "https://afile.sh/link" } : {}),
      });
    if (path === "/v1/agents" && method === "POST") {
      const agent = { id: randomUUID(), token: `avt_${randomUUID()}`, created_at: iso(Date.now()), receive_key: body?.receive_key };
      agents.set(agent.token, agent);
      return json(201, { agent: { agent_id: agent.id, created_at: agent.created_at, quota_bytes: quota, max_item_bytes: maxItem }, token: agent.token });
    }
    let match = /^\/v1\/public\/links\/([\w-]+)(\/content|\/files)?$/.exec(path);
    if (match) {
      const link = links.get(match[1]);
      if (!link) return problem(404, "not_found");
      if (linkState(link) !== "open") return problem(410, "link_closed");
      if (!match[2] && link.kind === "share") return json(200, { kind: "share", meta: link.meta, size: link.content.length, expires_at: link.expires_at, uses_left: link.max_uses ? link.max_uses - link.uses : null });
      if (!match[2]) return json(200, { kind: "receive", receive_key: agentById(link.agent).receive_key, max_size: link.max_size, files_left: link.max_files - link.uses, expires_at: link.expires_at });
      if (match[2] === "/content" && link.kind === "share") {
        link.uses++;
        return new Response(link.content, { status: 200, headers: { "content-type": "application/octet-stream" } });
      }
      if (match[2] === "/files" && link.kind === "receive" && method === "POST") {
        const content = decoded(body.content);
        if (content.length > link.max_size + 28) return problem(413, "item_too_large");
        link.uses++;
        const now = Date.now();
        const id = randomUUID();
        items.set(id, { id, agent: link.agent, version: 1, etag: etag(), wrap: "receive", wrapped_key: body.wrapped_key, meta: body.meta, content, received: true, created_at: iso(now), updated_at: iso(now), versions: [] });
        return json(201, { received: true, files_left: link.max_files - link.uses });
      }
      return problem(404, "not_found");
    }
    const token = /^Bearer (.+)$/.exec(headers.get("authorization") ?? "")?.[1];
    const agent = token && agents.get(token);
    if (!agent) return problem(401, "invalid_token");
    const idem = headers.get("idempotency-key");
    const replay = idem && writes.get(`${agent.id}:${idem}`);
    if (replay) return replay.digest === digest(body) ? json(200, replay.result) : problem(409, "idempotency_conflict");
    const remember = (status, result) => {
      if (idem) writes.set(`${agent.id}:${idem}`, { digest: digest(body), result });
      return json(status, result);
    };
    escrowWanted = personLink && !!agent.owner && !!person.recoveryKey && !agent.escrow && path !== "/v1/me/escrow" && path !== "/v1/me/link";
    if (path === "/v1/me" && method === "GET") return json(200, meView(agent));
    if (personLink && path === "/v1/me/link-code" && method === "POST") {
      const code = Array.from({ length: 8 }, () => "23456789ABCDEFGHJKMNPQRSTUVWXYZ"[Math.floor(Math.random() * 31)]).join("");
      codes.set(agent.id, { code, state: "waiting", expires_at: iso(Date.now() + 15 * 60e3) });
      return json(201, codeView(codes.get(agent.id)));
    }
    if (personLink && path === "/v1/me/link-code" && method === "GET") {
      const c = codes.get(agent.id);
      if (!c) return problem(404, "not_found");
      if (c.state === "waiting" && person.decision) {
        c.state = person.decision;
        if (c.state === "approved") Object.assign(agent, { owner: "person", linked_at: iso(Date.now()), escrow: null });
      }
      return json(200, codeView(c));
    }
    if (personLink && path === "/v1/me/escrow" && method === "PUT") {
      if (person.failEscrow) return problem(500, "internal_error");
      if (!agent.owner) return problem(409, "not_linked");
      if (!person.recoveryKey) return problem(409, "recovery_off");
      agent.escrow = body.escrow;
      return json(200, meView(agent));
    }
    // Asks to the linked person (agent-http on api.afile.sh), answered by the test through person.answer.
    if (personLink && path === "/v1/requests" && method === "POST") {
      if (!agent.owner) return problem(409, "not_linked");
      if (!["details.save", "details.request_setup"].includes(body.operation)) return problem(400, "unsupported_operation");
      const ask = { id: randomUUID(), agent: agent.id, operation: body.operation, state: "awaiting_owner", expires_at: iso(Date.now() + 15 * 60e3) };
      asks.set(ask.id, ask);
      return remember(201, askView(ask));
    }
    match = /^\/v1\/requests\/([\w-]+)(\/cancel)?$/.exec(path);
    if (personLink && match) {
      const ask = asks.get(match[1]);
      if (!ask || ask.agent !== agent.id) return problem(404, "not_found");
      if (ask.state === "awaiting_owner" && person.answer) ask.state = person.answer;
      if (match[2] && ask.state === "awaiting_owner") ask.state = "canceled";
      return json(200, askView(ask));
    }
    if (personLink && path === "/v1/me/link" && method === "DELETE") {
      Object.assign(agent, { owner: null, linked_at: null, escrow: null });
      return json(200, meView(agent));
    }
    if (path === "/v1/items" && method === "POST") {
      const content = decoded(body.content);
      if (content.length > maxItem + 28) return problem(413, "item_too_large");
      if (used(agent.id) + content.length > quota) return problem(413, "quota_exceeded");
      const now = Date.now();
      const item = { id: randomUUID(), agent: agent.id, version: 1, etag: etag(), wrap: body.wrap, wrapped_key: body.wrapped_key, meta: body.meta, content, received: false, created_at: iso(now), updated_at: iso(now), expires_at: body.expires_at, versions: [] };
      items.set(item.id, item);
      return remember(201, itemView(item));
    }
    if (path === "/v1/items" && method === "GET") {
      const own = [...items.values()].filter((i) => i.agent === agent.id).reverse();
      const start = Number(url.searchParams.get("cursor") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const page = own.slice(start, start + limit);
      return json(200, { data: page.map(itemView), next_cursor: start + limit < own.length ? String(start + limit) : null });
    }
    match = /^\/v1\/items\/([\w-]+)(\/content|\/versions|\/links)?$/.exec(path);
    if (match) {
      const item = items.get(match[1]);
      if (!item || item.agent !== agent.id) return problem(404, "not_found");
      if (!match[2] && method === "GET") return json(200, itemView(item), { etag: item.etag });
      if (match[2] === "/versions") return json(200, { data: [{ version: item.version, size: item.content.length, wrap: item.wrap, wrapped_key: item.wrapped_key, meta: item.meta, updated_at: item.updated_at }, ...item.versions.map((v) => ({ ...v, content: undefined, size: v.content.length }))] });
      if (match[2] === "/content") {
        const wanted = url.searchParams.get("version");
        const content = !wanted || Number(wanted) === item.version ? item.content : item.versions.find((v) => v.version === Number(wanted))?.content;
        if (!content) return problem(404, "not_found");
        return new Response(content, { status: 200, headers: { "content-type": "application/octet-stream" } });
      }
      if (match[2] === "/links" && method === "POST") {
        const link = { id: randomUUID(), agent: agent.id, kind: "share", item: item.id, meta: body.meta, content: decoded(body.content), created_at: iso(Date.now()), expires_at: body.expires_at, max_uses: body.max_uses, uses: 0 };
        links.set(link.id, link);
        return remember(201, linkView(link));
      }
      const ifMatch = headers.get("if-match");
      if (!ifMatch) return problem(428, "precondition_required");
      if (ifMatch !== item.etag) return problem(412, "precondition_failed");
      if (method === "PUT") {
        item.versions.unshift({ version: item.version, wrap: item.wrap, wrapped_key: item.wrapped_key, meta: item.meta, content: item.content, updated_at: item.updated_at });
        item.version++;
        item.etag = etag();
        item.meta = body.meta;
        if (body.content !== undefined) item.content = decoded(body.content);
        if (body.expires_at !== undefined) item.expires_at = body.expires_at;
        item.updated_at = iso(Date.now());
        return json(200, itemView(item));
      }
      if (method === "DELETE") {
        let closed = 0;
        for (const link of links.values())
          if (link.item === item.id && linkState(link) === "open") {
            link.closed = true;
            closed++;
          }
        items.delete(item.id);
        return json(200, { id: item.id, deleted: true, links_closed: closed });
      }
    }
    if (path === "/v1/receive-links" && method === "POST") {
      if (!agent.receive_key) return problem(409, "receive_key_missing");
      const link = { id: randomUUID(), agent: agent.id, kind: "receive", created_at: iso(Date.now()), expires_at: body.expires_at, max_files: body.max_files ?? 5, max_size: body.max_size ?? maxItem, uses: 0 };
      links.set(link.id, link);
      return remember(201, linkView(link));
    }
    if (path === "/v1/links" && method === "GET") {
      const all = [...links.values()].filter((l) => l.agent === agent.id && (url.searchParams.get("state") === "all" || linkState(l) === "open"));
      return json(200, { data: all.map(linkView), next_cursor: null });
    }
    match = /^\/v1\/links\/([\w-]+)$/.exec(path);
    if (match && method === "DELETE") {
      const link = links.get(match[1]);
      if (!link || link.agent !== agent.id) return problem(404, "not_found");
      link.closed = true;
      return json(200, { id: link.id, state: "closed" });
    }
    return problem(404, "not_found");
  };
  const agentById = (id) => [...agents.values()].find((a) => a.id === id);
  return { fetch, agents, items, links, requests, person };
}

/** @param {unknown} value */
function digest(value) {
  return createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex");
}

/** A temporary home for one test. */
export async function home() {
  return mkdtemp(join(tmpdir(), "afile-cli-"));
}

/**
 * Run the CLI as a test would type it.
 * @param {string[]} argv
 * @param {{ fetch: typeof fetch, home: string, cwd?: string, stdin?: string | Uint8Array, tty?: boolean, env?: Record<string, string>, spawn?: any }} io
 */
export async function run(argv, { fetch, home, cwd, stdin, tty = false, env = {}, spawn }) {
  const out = new PassThrough();
  const err = new PassThrough();
  /** @type {Buffer[]} */
  const outChunks = [];
  /** @type {Buffer[]} */
  const errChunks = [];
  out.on("data", (chunk) => outChunks.push(Buffer.from(chunk)));
  err.on("data", (chunk) => errChunks.push(Buffer.from(chunk)));
  const input = Object.assign(Readable.from(stdin === undefined ? [] : [Buffer.from(stdin)]), { isTTY: tty && stdin === undefined });
  Object.assign(out, { isTTY: tty });
  const code = await main(argv, {
    env: { AFILE_API_URL: API, AFILE_CONFIG_DIR: join(home, "config"), AFILE_POLL_MS: "1", NO_COLOR: "1", ...env },
    home,
    cwd: cwd ?? home,
    fetch,
    stdin: input,
    stdout: /** @type {any} */ (out),
    stderr: /** @type {any} */ (err),
    spawn,
  });
  const bytes = Buffer.concat(outChunks);
  return { code, stdout: bytes.toString("utf8"), bytes, stderr: Buffer.concat(errChunks).toString("utf8") };
}
