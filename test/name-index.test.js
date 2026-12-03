import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtemp, readFile, readdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomBytes} from "node:crypto";
import {idsNamed} from "../src/name-index.js";

test("reuses encrypted names across invocations and rechecks revision, duplicate names and expiry", async () => {
  const indexRoot = await mkdtemp(join(tmpdir(), "names-test-"));
  try {
    const key = randomBytes(32).toString("base64url");
    let revision = 1, now = 1000, scans = 0;
    const client = {indexRoot, origin: "https://example.test", itemsRevision: async () => ({revision, now, agent: "agent"})};
    let rows = [{id:"a",name:"PRIVATE_NAME"},{id:"b", name:"PRIVATE_NAME", expires_at:new Date(2000).toISOString()}];
    const list = async () => { scans++; return rows.map((item) => ({item,meta:{name:item.name}})); };
    assert.deepEqual(await idsNamed(client,key,"PRIVATE_NAME",list), ["a","b"]);
    now = 3000;
    assert.deepEqual(await idsNamed({...client},key,"PRIVATE_NAME",list), ["a"]);
    assert.equal(scans,1);
    const [file] = await readdir(indexRoot);
    assert.ok(!(await readFile(join(indexRoot,file))).includes("PRIVATE_NAME"));
    revision++; rows = [{id:"a",name:"RENAMED"}];
    assert.deepEqual(await idsNamed(client,key,"PRIVATE_NAME",list), []);
    assert.deepEqual(await idsNamed(client,key,"RENAMED",list), ["a"]);
    assert.equal(scans,2);
    const legacy = {...client,itemsRevision:async()=>({ data:[],next_cursor:null })};
    assert.deepEqual(await idsNamed(legacy,key,"RENAMED",list), ["a"]);
  } finally { await rm(indexRoot,{recursive:true,force:true}); }
});
