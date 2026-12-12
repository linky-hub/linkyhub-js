import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../index.js", import.meta.url));
const run = (args, env = {}) => new Promise((resolve) =>
  execFile(process.execPath, [cli, ...args], { env: { ...process.env, ...env } }, (e, stdout, stderr) => resolve({ code: e?.code ?? 0, stdout, stderr })));

test("--version, -v, -V and version print the CLI and SDK versions", async () => {
  const cliV = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  const sdkV = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).version;
  for (const flag of ["--version", "-v", "-V", "version"]) {
    const r = await run([flag]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trim(), `linkyhub ${cliV} (@linkyhub/sdk ${sdkV})`);
  }
});

test("validate: theme ranges fail, unknown fields warn; --schema live uses the API's schemas", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  const f = join(dir, "page.json");
  const theme = { backgroundColor: "#fff", textColor: "#111", buttonColor: "#000", accentColor: "#000", secondaryColor: "#eee", fontFamily: "Inter", fontSource: "system", layout: "CENTERED", buttonStyle: "rounded", buttonRadius: 99, backgroundType: "SOLID", sparkle: 1 };
  writeFileSync(f, JSON.stringify({ theme, blocks: [] }));
  const bundled = await run(["validate", "-f", f, "--json"]);
  assert.equal(bundled.code, 1);
  const res = JSON.parse(bundled.stdout);
  assert.deepEqual(res.errors, ["theme.buttonRadius: at most 64"]);
  assert.match(res.warnings.join(), /theme\.sparkle: unknown setting/);

  const hits = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname.replace(/^\/api\/v3/, "");
    hits.push(path);
    res.setHeader("content-type", "application/json");
    if (path === "/block-types") return res.end(JSON.stringify({ types: [] }));
    if (path === "/theme-schema") return res.end(JSON.stringify({ themeSchema: { type: "object", properties: { buttonRadius: { type: "integer", maximum: 100 }, sparkle: { type: "number" } } } }));
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((r) => server.listen(0, r));
  const live = await run(["validate", "-f", f, "--json", "--schema", "live"], { LINKYHUB_API_KEY: "ak_test", LINKYHUB_API_URL: `http://127.0.0.1:${server.address().port}` });
  server.close();
  assert.equal(live.code, 0, live.stdout + live.stderr);
  assert.deepEqual(JSON.parse(live.stdout), { valid: true, errors: [], warnings: [] });
  assert.deepEqual(hits.sort(), ["/block-types", "/theme-schema"]);
});
