#!/usr/bin/env node
// linkyhub <command>. Key from LINKYHUB_API_KEY or `linkyhub login`.
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { LinkyHub, LinkyHubError, validateSpec, blockTypes } from "@linkyhub/sdk";
import { c, uploadMethod, renderPlan, openCache, uploadLocalFiles, checkProxy } from "./lib.js";

const BASE = (process.env.LINKYHUB_API_URL ?? "https://linkyhub.net/api/v3").replace(/\/$/, "");
const dir = join(homedir(), ".config", "linkyhub");
const file = join(dir, "credentials.json");
const savedKey = () => { try { return JSON.parse(readFileSync(file, "utf8")).apiKey; } catch { return undefined; } };
const key = () => process.env.LINKYHUB_API_KEY ?? savedKey();
const die = (m) => { process.stderr.write(m + "\n"); process.exit(1); };
const out = (v) => process.stdout.write((typeof v === "string" ? v : JSON.stringify(v, null, 2)) + "\n");

let client;
const lh = () => {
  if (!key()) die("Not signed in. Run `linkyhub login <api key>` or set LINKYHUB_API_KEY.");
  return (client ??= new LinkyHub({ token: key(), baseUrl: BASE }));
};
async function api(method, path, body, query) {
  try { return await lh().raw(method, path, { body, query }); }
  catch (e) {
    if (e instanceof LinkyHubError) { out(e.body ?? e.message); process.exit(1); }
    die(e.message);
  }
}
const parseJson = (s) => { if (s === undefined) return undefined; try { return JSON.parse(s); } catch { die(`Body must be JSON: ${s}`); } };

const OPTS = {
  page: { type: "string" }, file: { type: "string", short: "f" }, prune: { type: "boolean" }, draft: { type: "boolean" },
  yes: { type: "boolean", short: "y" }, json: { type: "boolean" }, platform: { type: "string" }, path: { type: "string" }, write: { type: "string" },
};

// GET /page answers { page: { id } } for the account's main page; fall back to the page list.
async function pageId(v) {
  if (v) return v;
  const main = await lh().raw("GET", "/page").catch(() => null);
  const id = main?.page?.id ?? main?.id;
  if (id) return id;
  const list = await api("GET", "/pages");
  const pages = list?.data ?? list?.pages ?? [];
  if (pages.length === 1) return pages[0].id;
  if (!pages.length) die("This account has no page yet; create one in the dashboard first.");
  die(`This account has ${pages.length} pages; pass --page <id>:\n` + pages.map((p) => `  ${p.id}  ${p.slug ?? ""} ${p.status ?? ""}`).join("\n"));
}
function readSpec(f) {
  if (!f) die("Pass -f page.json");
  try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { die(`${f}: ${e.message}`); }
}
// Validate offline, then swap local file paths for uploaded URLs (cached by content hash).
async function prepare(f, json) {
  const spec = readSpec(f);
  const errs = validateSpec(spec);
  if (errs.length) die(`${f} is not valid:\n  ${errs.join("\n  ")}`);
  const base = dirname(resolve(f));
  return uploadLocalFiles(spec, {
    base, cache: openCache(base),
    upload: async (p) => (await lh()[uploadMethod(p)](p)).url ?? die(`Upload of ${p} returned no url`),
    log: (m) => !json && process.stderr.write(c.dim(m) + "\n"),
  });
}

async function siteCheck(url) {
  if (!url) die("Usage: linkyhub site check <url>");
  const [server, local] = await Promise.all([api("GET", "/site/check", undefined, { url }), checkProxy(url)]);
  if (values.json) { out({ server, local }); if (!local.ok) process.exit(1); return; }
  out(c.bold("Server check")); out(server);
  out(c.bold("\nFrom here")); for (const n of local.notes) out(c.dim("  " + n));
  for (const p of local.problems) out(c.red("  ✗ " + p));
  if (local.ok) out(c.green("  ✓ no redirects off the path, no cookies, canonical is on your domain"));
  else process.exit(1);
}

const HELP = `linkyhub: Linky Hub from the terminal

Page as code
  pull [--page id] > page.json       export a page as a spec
  validate -f page.json              check a spec offline against the block schemas
  plan -f page.json [--prune]        show what apply would change (--prune: remove blocks not in the file)
  apply -f page.json [--prune] [--draft] [--yes]
                                     make the page match (--draft: save as a draft and print a preview URL)
  types [TYPE]                       list block types, or show one's settings schema

Your own domain
  proxy --platform nginx|cloudflare-worker|vercel|next|caddy --path /links [--write file]
  site check <url>                   check a proxied page (redirects, cookies, canonical); alias: proxy check
  site | site set <url>              show or set your page's address on your site (Pro)

Account and raw API
  login <api key> | logout | whoami
  get|post|put|patch|delete <path> [json]   any API call, e.g. linkyhub get /links
  docs                               API reference

Add --json for machine-readable output.  API: ${BASE}`;

const argv = process.argv.slice(2);
const cmd = argv[0];
let values = {}, a = [];
if (!["get", "post", "put", "patch", "delete", "login"].includes(cmd)) {
  try { ({ values, positionals: a } = parseArgs({ args: argv.slice(1), options: OPTS, allowPositionals: true })); } catch (e) { die(e.message); }
} else a = argv.slice(1);

switch (cmd) {
  case "login":
    if (!a[0]) die("Usage: linkyhub login <api key>");
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify({ apiKey: a[0] }), { mode: 0o600 });
    chmodSync(file, 0o600);
    out(await api("GET", "/me"));
    break;
  case "logout": writeFileSync(file, "{}", { mode: 0o600 }); console.log("Signed out."); break;
  case "whoami": out(await api("GET", "/me")); break;
  case "get": case "post": case "put": case "patch": case "delete":
    if (!a[0]) die(`Usage: linkyhub ${cmd} <path> [json]`);
    out(await api(cmd, a[0], parseJson(a[1]))); break;
  case "site":
    if (a[0] === "check") { await siteCheck(a[1]); break; }
    if (a[0] === "set") { if (!a[1]) die("Usage: linkyhub site set <url>"); out(await api("PUT", "/site", { siteUrl: a[1] })); }
    else out(await api("GET", "/site"));
    break;

  case "pull": out(await api("GET", `/pages/${encodeURIComponent(await pageId(values.page))}/export`)); break;

  case "validate": {
    const errs = validateSpec(readSpec(values.file));
    if (values.json) out({ valid: !errs.length, errors: errs });
    else out(errs.length ? c.red(`${errs.length} problem(s):\n  `) + errs.join("\n  ") : c.green("Valid."));
    if (errs.length) process.exit(1);
    break;
  }

  case "plan": {
    const spec = await prepare(values.file, values.json);
    const id = encodeURIComponent(await pageId(values.page));
    const plan = await api("POST", `/pages/${id}/plan`, spec, values.prune ? { prune: "true" } : undefined);
    out(values.json ? plan : renderPlan(plan));
    break;
  }

  case "apply": {
    const spec = await prepare(values.file, values.json);
    const id = encodeURIComponent(await pageId(values.page));
    if (!values.yes) {
      const plan = await api("POST", `/pages/${id}/plan`, spec, values.prune ? { prune: "true" } : undefined);
      out(renderPlan(plan));
      if (!plan?.changes?.length) break;
      if (!process.stdin.isTTY) die("Not a terminal; pass --yes to apply.");
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const ok = /^y(es)?$/i.test(await rl.question(`\n${values.draft ? "Save as draft" : "Apply and publish"}? [y/N] `));
      rl.close();
      if (!ok) die("Cancelled.");
    }
    const res = await api("POST", `/pages/${id}/apply`, { spec, prune: !!values.prune, draft: !!values.draft, publish: !values.draft });
    if (values.json) { out(res); break; }
    if (values.yes) out(renderPlan(res));
    out(c.green(`\n${values.draft ? "Draft saved" : "Published"}`) + c.dim(` (revision ${res?.revisionId ?? "?"})`));
    if (res?.previewUrl) out(`Preview: ${res.previewUrl}`);
    if (res?.publishedAt) out(`Published at ${res.publishedAt}`);
    break;
  }

  case "types": {
    if (a[0]) {
      const t = blockTypes.find((x) => x.type === a[0].toUpperCase()) ?? die(`Unknown block type ${a[0]}. Run \`linkyhub types\`.`);
      out(values.json ? t : { type: t.type, description: t.description, pro: t.pro, singleton: t.singleton, settingsSchema: t.settingsSchema, defaults: t.defaults });
    } else if (values.json) out(blockTypes.map(({ type, label, group, pro }) => ({ type, label, group, pro })));
    else out(blockTypes.map((t) => `${t.type.padEnd(16)} ${t.label}${t.pro ? c.yellow(" (Pro)") : ""}  ${c.dim(t.description)}`).join("\n"));
    break;
  }

  case "proxy": {
    if (a[0] === "check") { await siteCheck(a[1]); break; }
    if (!values.platform || !values.path) die("Usage: linkyhub proxy --platform nginx|cloudflare-worker|vercel|next|caddy --path /links [--write file]");
    const res = await api("GET", "/site/proxy-snippet", undefined, { platform: values.platform, path: values.path });
    const snippet = typeof res === "string" ? res : res?.snippet ?? res?.code;
    if (values.json || typeof snippet !== "string") { out(res); break; }
    if (values.write) { writeFileSync(values.write, snippet.endsWith("\n") ? snippet : snippet + "\n"); out(`Wrote ${values.write}`); }
    else out(snippet);
    break;
  }

  case "docs": console.log("https://linkyhub.net/docs"); break;
  default: console.log(HELP); if (cmd && cmd !== "help" && cmd !== "--help" && cmd !== "-h") process.exit(1);
}
