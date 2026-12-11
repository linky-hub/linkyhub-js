import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderPlan, openCache, uploadLocalFiles, sha256, checkProxy } from "../lib.js";

const plain = new Proxy({}, { get: () => (s) => String(s) });

test("renderPlan shows adds, field-level updates, removes and a summary", () => {
  const out = renderPlan({ changes: [
    { kind: "create", key: "shop", type: "LINK", after: { settings: { title: "Shop" } } },
    { kind: "update", key: "bio", type: "TEXT", before: { settings: { content: "a", align: "left" } }, after: { settings: { content: "b", align: "left" } } },
    { kind: "delete", key: "old", type: "LINK", before: {} },
  ] }, plain);
  assert.match(out, /\+ create shop LINK/);
  assert.match(out, /\+ settings\.title: "Shop"/);
  assert.match(out, /~ settings\.content: "a" → "b"/);
  assert.doesNotMatch(out, /align/);
  assert.match(out, /- delete old/);
  assert.match(out, /Plan: 1 to add, 1 to change, 1 to remove\./);
  assert.equal(renderPlan({ changes: [] }, plain), "No changes. The page matches the spec.");
});

test("local files are uploaded once per content hash and cached on disk", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  writeFileSync(join(dir, "a.png"), "AAA");
  writeFileSync(join(dir, "b.png"), "AAA"); // same content, different name
  const uploads = [];
  const upload = async (p) => (uploads.push(p), `https://cdn/${uploads.length}`);
  const spec = { profile: { avatar: "./a.png" }, blocks: [{ settings: { thumbnailUrl: "./b.png", url: "https://x", path: "/links" } }] };
  const out = await uploadLocalFiles(spec, { base: dir, cache: openCache(dir), upload });
  assert.equal(uploads.length, 1);
  assert.equal(out.profile.avatar, "https://cdn/1");
  assert.equal(out.blocks[0].settings.thumbnailUrl, "https://cdn/1");
  assert.equal(out.blocks[0].settings.path, "/links");
  assert.equal(JSON.parse(readFileSync(join(dir, ".linkyhub/cache.json"), "utf8")).uploads[sha256("AAA")], "https://cdn/1");
  await uploadLocalFiles(spec, { base: dir, cache: openCache(dir), upload }); // fresh read from disk
  assert.equal(uploads.length, 1);
});

test("checkProxy flags redirects off the path, cookies and a wrong canonical", async () => {
  const fake = async (url) => url.endsWith("/")
    ? new Response(null, { status: 308, headers: { location: "https://acme.linkyhub.net/" } })
    : new Response('<link rel="canonical" href="https://acme.linkyhub.net/">', { headers: { "content-type": "text/html", "set-cookie": "a=1" } });
  const r = await checkProxy("https://acme.com/links", fake);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes("redirects to https://acme.linkyhub.net/")));
  assert.ok(r.problems.some((p) => p.includes("sets a cookie")));
  assert.ok(r.problems.some((p) => p.includes("canonical")));
  const good = async (url) => url.endsWith("/")
    ? new Response(null, { status: 308, headers: { location: "/links" } })
    : new Response('<link rel="canonical" href="https://acme.com/links">', { headers: { "content-type": "text/html" } });
  assert.deepEqual((await checkProxy("https://acme.com/links", good)).problems, []);
});
