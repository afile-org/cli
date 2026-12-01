import assert from "node:assert/strict";
import test from "node:test";
import { detectAgent, negativeValues, outOfDate } from "../src/main.js";
import * as storage from "../src/storage.js";
import * as person from "../src/server.js";

test("sizes read the way the docs write them", () => {
  assert.equal(storage.size(0), "0 B");
  assert.equal(storage.size(1536), "1.5 KiB");
  assert.equal(storage.size(25 * 1024 * 1024), "25 MiB");
  assert.equal(storage.size(1024 ** 3), "1 GiB");
});

test("durations and dates become an end time, within limits", () => {
  const hour = Date.parse(storage.until("1h"));
  assert.ok(Math.abs(hour - Date.now() - 3600e3) < 2000);
  assert.ok(Date.parse(storage.until("2w")) > Date.now() + 13 * 86400e3);
  assert.throws(() => storage.until("soon"), /takes a time from now/);
  assert.throws(() => storage.until("2020-01-01"), /takes a time from now/);
  assert.throws(() => storage.until("31d", { max: 30 * 86400e3 }), /at most 30 days/);
});

test("links are recognised from the URL, keeping what follows #", () => {
  const id = "0b6d1c1e-7a52-4c55-9f0e-3b1a2c4d5e6f";
  assert.deepEqual(storage.parseLink(`https://afile.sh/s/${id}#key`), { origin: "https://afile.sh", kind: "share", id, fragment: "key" });
  assert.equal(storage.parseLink(`https://afile.sh/r/${id}`)?.kind, "receive");
  assert.equal(storage.parseLink("report.pdf"), null);
  assert.equal(storage.parseLink(`https://afile.sh/x/${id}`), null);
});

test("names: items take most text, secrets take environment-variable names", () => {
  assert.equal(storage.checkName("Q3 report.pdf"), "Q3 report.pdf");
  assert.throws(() => storage.checkName("../etc"), /without slashes/);
  assert.equal(storage.checkSecretName("OPENAI_API_KEY"), "OPENAI_API_KEY");
  assert.throws(() => storage.checkSecretName("open ai"), /environment variable/);
  assert.equal(storage.localName("a/b.txt"), "a_b.txt");
});

test("text is told from bytes", () => {
  assert.ok(storage.isText(new TextEncoder().encode("hello ✓")));
  assert.ok(!storage.isText(new Uint8Array([0, 1, 2])));
  assert.ok(!storage.isText(new Uint8Array([0xff, 0xfe])));
  assert.equal(storage.mediaType("a.pdf", new Uint8Array()), "application/pdf");
  assert.equal(storage.mediaType("README", new TextEncoder().encode("hi")), "text/plain");
});

test("server origins and ask states read plainly", () => {
  assert.equal(person.serverOrigin("https://server.example"), "https://server.example");
  assert.throws(() => person.serverOrigin("http://server.example"), /https:\/\//);
  assert.throws(() => person.serverOrigin("https://server.example/path"), /no path/);
  assert.equal(person.describe({ state: "awaiting_owner" }, undefined), "Waiting for your person.");
  assert.equal(
    person.describe({ state: "confirmed", result: { order_id: "1846", delivery_address_status: "accepted" } }, { id: "x", what: "address", operation: "", recipient: "northline", created_at: "" }),
    "northline accepted the address for order 1846.",
  );
  assert.equal(person.describe({ state: "confirmed", result: { detail_status: "saved" } }, undefined), "Your person saved it in aFile.");
  assert.ok(person.finished("declined") && !person.finished("awaiting_owner"));
  assert.match(person.linkFile("/c", "https://127.0.0.1:8443"), /\/c\/servers\/127\.0\.0\.1_8443\.json$/);
});

test("waiting stops when the ask is decided", async () => {
  const states = ["awaiting_owner", "awaiting_owner", "confirmed"];
  let checks = 0;
  const final = await person.waitFor(async () => ({ state: states[checks++] }), { every: 0, sleep: async () => {} });
  assert.equal(final.state, "confirmed");
  assert.equal(checks, 3);
});

test("shared helpers behave as aMessage's do", () => {
  assert.equal(detectAgent({ CLAUDECODE: "1" }), "claude-code");
  assert.deepEqual(negativeValues(["--x", "-5"], { x: { type: "string" } }), ["--x=-5"]);
  assert.ok(outOfDate("0.1.0", "0.1.1"));
});

test("credentials and links saved by 0.1 under vault keep working", async () => {
  const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { loadCredentials } = await import("../src/config.js");
  const dir = await mkdtemp(join(tmpdir(), "afile-"));
  const file = join(dir, "credentials.json");
  await writeFile(file, JSON.stringify({ "https://api.afile.sh/v1": { agent_id: "a", token: "t", connected_at: "x", vault: "https://server.example" } }));
  const saved = await loadCredentials(file, "https://api.afile.sh/v1");
  assert.equal(saved?.server, "https://server.example");
  assert.equal(/** @type {any} */ (saved).vault, undefined);
  assert.match(person.linkFile(dir, "https://server.example"), /\/servers\/server\.example\.json$/);
  await mkdir(join(dir, "vault"));
  await writeFile(join(dir, "vault", "server.example.json"), "{}");
  assert.match(person.linkFile(dir, "https://server.example"), /\/vault\/server\.example\.json$/);
});
