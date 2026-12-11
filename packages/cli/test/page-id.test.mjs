import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../index.js", import.meta.url));

// Runs `linkyhub pull` against a fake API whose GET /page and GET /pages answer as given.
async function pull({ page, pages }) {
  const hits = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname.replace(/^\/api\/v3/, "");
    hits.push(path);
    res.setHeader("content-type", "application/json");
    if (path === "/page") return page ? res.end(JSON.stringify(page)) : ((res.statusCode = 404), res.end("{}"));
    if (path === "/pages") return res.end(JSON.stringify({ data: pages ?? [] }));
    const m = path.match(/^\/pages\/([^/]+)\/export$/);
    if (m) return res.end(JSON.stringify({ blocks: [], from: m[1] }));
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
