import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../index.js", import.meta.url));

// Runs `linkyhub pull` against a fake API whose GET /page and GET /pages answer as given.
async function pull({ page, pages, pixels }) {
  const hits = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname.replace(/^\/api\/v3/, "");
    hits.push(path);
    res.setHeader("content-type", "application/json");
    if (path === "/page") return page ? res.end(JSON.stringify(page)) : ((res.statusCode = 404), res.end("{}"));
    if (path === "/pages") return res.end(JSON.stringify({ data: pages ?? [] }));
    const m = path.match(/^\/pages\/([^/]+)\/export$/);
    if (m) return res.end(JSON.stringify({ blocks: [], from: m[1], linkSettings: null }));
    if (path === "/pixels" && pixels) return res.end(JSON.stringify({ providers: [], pixels }));
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const result = await new Promise((resolve) =>
    execFile(process.execPath, [cli, "pull"], { env: { ...process.env, LINKYHUB_API_KEY: "ak_test", LINKYHUB_API_URL: url } },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
  server.close();
  return { ...result, hits };
}

test("pull without --page uses the main page from GET /page ({ page: { id } })", async () => {
  const r = await pull({ page: { page: { id: "pg_main" } } });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.hits.includes("/pages/pg_main/export"), r.hits.join());
});

test("pull without --page falls back to the only page in GET /pages", async () => {
  const r = await pull({ pages: [{ id: "pg_only" }] });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.hits.includes("/pages/pg_only/export"), r.hits.join());
});

test("several pages and no main page: the error lists the page ids", async () => {
  const r = await pull({ pages: [{ id: "pg_a", slug: "a" }, { id: "pg_b", slug: "b" }] });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr + r.stdout, /pg_a[\s\S]*pg_b/);
});

test("preview writes the render bytes; media upload prints URLs", async () => {
  const { mkdtempSync, writeFileSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  writeFileSync(join(dir, "a.png"), "A");
  const hits = [];
  const server = createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    hits.push(u.pathname.replace(/^\/api\/v3/, "") + u.search);
    if (u.pathname.endsWith("/render")) return res.end(Buffer.from([1, 2, 3]));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ url: "https://cdn/a.png" }));
  });
  await new Promise((r) => server.listen(0, r));
  const env = { ...process.env, LINKYHUB_API_KEY: "ak_test", LINKYHUB_API_URL: `http://127.0.0.1:${server.address().port}` };
  const run = (args) => new Promise((resolve) => execFile(process.execPath, [cli, ...args], { env, cwd: dir }, (e, stdout, stderr) => resolve({ code: e?.code ?? 0, stdout, stderr })));
  const p = await run(["preview", "--page", "pg1", "--draft", "--out", join(dir, "o.png"), "--height", "full", "--no-freeze"]);
  const m = await run(["media", "upload", "a.png", "--json"]);
  server.close();
  assert.equal(p.code, 0, p.stderr);
  assert.deepEqual([...readFileSync(join(dir, "o.png"))], [1, 2, 3]);
  assert.ok(hits.includes("/pages/pg1/render?draft=true&height=full&freeze=false"), hits.join());
  assert.equal(m.code, 0, m.stderr);
  assert.deepEqual(JSON.parse(m.stdout), [{ file: "a.png", url: "https://cdn/a.png" }]);
});

test("pull omits null top-level fields and adds the main page's pixels", async () => {
  const r = await pull({ page: { page: { id: "pg_main" } }, pixels: [{ provider: "META", pixelId: "1", extra: {}, isActive: true }] });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { blocks: [], from: "pg_main", pixels: [{ provider: "META", pixelId: "1" }] });
});

test("preview --consent reports banner and pixels from a spec file", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const f = join(mkdtempSync(join(tmpdir(), "lh-")), "page.json");
  writeFileSync(f, JSON.stringify({ theme: { components: { pageSettings: { consent: { mode: "banner" } } } }, pixels: [{ provider: "META", pixelId: "1" }], blocks: [] }));
  const r = await new Promise((resolve) => execFile(process.execPath, [cli, "preview", "--consent", "undecided", "--region", "eu", "-f", f, "--json"],
    { env: { ...process.env, LINKYHUB_API_KEY: "ak_test", LINKYHUB_API_URL: "http://127.0.0.1:9" } }, (e, stdout, stderr) => resolve({ code: e?.code ?? 0, stdout, stderr })));
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.banner, "builtin");
  assert.deepEqual(out.blocked, [{ provider: "META", category: "marketing" }]);
});
