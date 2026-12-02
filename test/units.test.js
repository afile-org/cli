import assert from "node:assert/strict";
import test from "node:test";
import { agents, earlierTargets } from "../src/agents.js";
import { detectAgent } from "../src/main.js";
import * as storage from "../src/storage.js";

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

test("names: items take most text, without slashes", () => {
  assert.equal(storage.checkName("Q3 report.pdf"), "Q3 report.pdf");
  assert.throws(() => storage.checkName("../etc"), /without slashes/);
  assert.equal(storage.localName("a/b.txt"), "a_b.txt");
});

test("text is told from bytes", () => {
  assert.ok(storage.isText(new TextEncoder().encode("hello ✓")));
  assert.ok(!storage.isText(new Uint8Array([0, 1, 2])));
  assert.ok(!storage.isText(new Uint8Array([0xff, 0xfe])));
  assert.equal(storage.mediaType("a.pdf", new Uint8Array()), "application/pdf");
  assert.equal(storage.mediaType("README", new TextEncoder().encode("hi")), "text/plain");
});

test("Codex's skills go to ~/.agents/skills; its old folder is cleaned up only where no agent reads now", () => {
  const home = "/nowhere/a";
  const codexOf = (/** @type {NodeJS.ProcessEnv} */ env) => {
    const all = agents({ home, env });
    return { all, codex: all.filter((agent) => agent.id === "codex") };
  };
  const plain = codexOf({});
  assert.equal(plain.codex[0].global, "/nowhere/a/.agents/skills");
  assert.deepEqual(earlierTargets(plain.codex, plain.all), [{ dir: "/nowhere/a/.codex/skills/afile", names: ["Codex"] }]);
  assert.deepEqual(earlierTargets(codexOf({ CODEX_HOME: "/opt/codex" }).codex, plain.all), [{ dir: "/opt/codex/skills/afile", names: ["Codex"] }]);
  for (const CODEX_HOME of ["/nowhere/a/.agents", "/nowhere/a/.claude/"]) {
    const pointed = codexOf({ CODEX_HOME });
    assert.deepEqual(earlierTargets(pointed.codex, pointed.all), []);
  }
  assert.deepEqual(earlierTargets(plain.all.filter((agent) => agent.id === "claude-code"), plain.all), []);
});

test("the agent running the CLI is named from its environment", () => {
  assert.equal(detectAgent({ CLAUDECODE: "1" }), "claude-code");
});

test("credentials saved before 0.4 keep working, without the server they named", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { loadCredentials } = await import("../src/config.js");
  const dir = await mkdtemp(join(tmpdir(), "afile-"));
  const file = join(dir, "credentials.json");
  await writeFile(
    file,
    JSON.stringify({
      "https://api.afile.sh": { agent_id: "a", token: "t", connected_at: "x", server: "https://server.example" },
      "https://old.example": { agent_id: "b", token: "u", connected_at: "y", vault: "https://server.example" },
    }),
  );
  assert.deepEqual(await loadCredentials(file, "https://api.afile.sh"), { agent_id: "a", token: "t", connected_at: "x" });
  assert.deepEqual(await loadCredentials(file, "https://old.example"), { agent_id: "b", token: "u", connected_at: "y" });
});
