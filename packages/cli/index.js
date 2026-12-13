#!/usr/bin/env node
// linkyhub <command>. Key from LINKYHUB_API_KEY or `linkyhub login`.
import { readFileSync, writeFileSync, mkdirSync, chmodSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { LinkyHub, LinkyHubError, validateSpec, blockTypes, pixelProviders, cmpProvider, googleTags } from "@linkyhub/sdk";
import { c, uploadMethod, renderPlan, renderWarnings, appliedLine, openCache, uploadLocalFiles, videoFlags, checkProxy, rateLimitLine, prepareVideo, stripVideoOptions, errorOutput, retryLine, statusLines, pullSpec, specPixels, pixelChanges, renderPixelChanges, consentPreview, renderConsentPreview } from "./lib.js";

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
  return (client ??= new LinkyHub({ token: key(), baseUrl: BASE, onRetry: (i) => process.stderr.write(c.dim(retryLine(i, values.json)) + "\n") }));
};
function fail(e) {
  const { stdout, stderr } = errorOutput(e, { json: values.json, debug: values.debug });
  if (stdout !== undefined) out(stdout);
  for (const line of stderr) process.stderr.write(line + "\n");
  process.exit(1);
}
async function api(method, path, body, query) {
  try { return await lh().raw(method, path, { body, query }); }
  catch (e) {
    if (e instanceof LinkyHubError) fail(e);
    die(e.message);
  }
}
const parseJson = (s) => { if (s === undefined) return undefined; try { return JSON.parse(s); } catch { die(`Body must be JSON: ${s}`); } };

const OPTS = {
  page: { type: "string" }, file: { type: "string", short: "f" }, prune: { type: "boolean" }, "prune-fields": { type: "boolean" }, draft: { type: "boolean" },
  yes: { type: "boolean", short: "y" }, json: { type: "boolean" }, platform: { type: "string" }, path: { type: "string" }, write: { type: "string" },
  "video-start": { type: "string" }, "video-duration": { type: "string" }, "video-width": { type: "string" }, mute: { type: "boolean" },
  out: { type: "string", short: "o" }, width: { type: "string" }, height: { type: "string" }, scheme: { type: "string" }, format: { type: "string" },
  "no-freeze": { type: "boolean" }, consent: { type: "string" }, region: { type: "string" }, extra: { type: "string" }, screenshot: { type: "string" }, schema: { type: "string" }, debug: { type: "boolean" },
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
// Upload a local file to the endpoint its type needs; video options pass through.
const sh = (cmd, args) => new Promise((ok, fail) => execFile(cmd, args, { maxBuffer: 4 << 20 }, (e, so) => (e ? fail(e) : ok(so))));
let ffmpeg;
const hasFfmpeg = () => (ffmpeg ??= sh("ffmpeg", ["-version"]).then(() => true, () => false));
// A long 429 (an hourly upload limit) is waited out with the same Idempotency-Key; short ones the SDK retries itself.
// Each finished upload is already in .linkyhub/cache.json, so Ctrl-C and a later re-run resume where this stopped.
async function uploadFile(p, video) {
  const method = uploadMethod(p);
  let file = p, opts = video;
  if (method === "uploadVideo") {
    try { ({ path: file, opts } = await prepareVideo(p, video ?? {}, { size: statSync(p).size, has: hasFfmpeg, run: sh, tmp: tmpdir() })); }
    catch (e) { process.stderr.write(c.yellow(`ffmpeg could not prepare ${p} (${e.message.split("\n")[0]}); uploading the original.`) + "\n"); }
  }
  const idempotencyKey = randomUUID();
  for (;;) {
    try { return (await lh()[method](file, { ...opts, idempotencyKey })).url ?? die(`Upload of ${p} returned no url`); }
    catch (e) {
      if (e instanceof LinkyHubError && e.status === 429 && e.retryAfter != null) {
        process.stderr.write(c.yellow(rateLimitLine(e.body, e.retryAfter)) + "\n");
        await new Promise((r) => setTimeout(r, e.retryAfter * 1000));
        continue;
      }
      if (e instanceof LinkyHubError) fail(e);
      die(`${p}: ${e.message}`);
    }
  }
}
// dryRun (plan): nothing is uploaded; cache hits are used and the rest are reported.
// --schema live: validate against GET /block-types and GET /theme-schema instead of the schemas bundled in the SDK.
async function schemas() {
  if (!values.schema || values.schema === "bundled") return undefined;
  if (values.schema !== "live") die("--schema is bundled (default) or live");
  const [b, t] = await Promise.all([api("GET", "/block-types"), api("GET", "/theme-schema")]);
  return { blockTypes: b.types, theme: t.themeSchema };
}
async function check(spec) {
  const warnings = [];
  const errors = validateSpec(stripVideoOptions(spec), { schemas: await schemas(), warnings });
  return { errors, warnings };
}
const yellowList = (ws) => c.yellow(`${ws.length} warning(s) (not blocking):\n  `) + ws.join("\n  ");
async function prepare(f, json, dryRun = false) {
  const spec = readSpec(f);
  const { errors: errs, warnings } = await check(spec);
  if (errs.length) die(`${f} is not valid:\n  ${errs.join("\n  ")}`);
  if (warnings.length && !json) process.stderr.write(yellowList(warnings) + "\n");
  const base = dirname(resolve(f));
  const pending = [];
  const res = await uploadLocalFiles(spec, {
    base, cache: openCache(base), dryRun, pending, video: videoFlags(values), upload: uploadFile,
    log: (m) => !json && process.stderr.write(c.dim(m) + "\n"),
  });
  if (pending.length && !json) process.stderr.write(c.yellow(`Will upload ${pending.length} file(s) on apply:`) + "\n" + pending.map((p) => `  ${p}\n`).join(""));
  return res;
}
// Pixels live on the account's main page (/pixels), outside the server's page spec: the CLI syncs them itself.
const livePixels = async () => specPixels((await call(() => lh().pixels.list()))?.pixels);
async function call(fn) {
  try { return await fn(); } catch (e) { if (e instanceof LinkyHubError) fail(e); die(e.message); }
}
function pixelsOf(spec) {
  if (spec.pixels === undefined || spec.pixels === null) return null;
  if (values.page) die("The pixels section applies to the account's main page; drop --page or the pixels section.");
  return spec.pixels;
}
const withoutPixels = ({ pixels, ...spec }) => spec;
async function syncPixels(desired, apply) {
  if (!desired) return;
  const current = await livePixels();
  const changes = pixelChanges(current, desired, !!values.prune);
  if (!values.json && (changes.set.length || changes.remove.length)) process.stderr.write(renderPixelChanges(changes, current) + "\n");
  if (!apply) return changes;
  for (const p of changes.set) await call(() => lh().pixels.set({ path: { provider: p.provider }, body: { pixelId: p.pixelId, ...(p.extra ? { extra: p.extra } : {}) } }));
  for (const provider of changes.remove) await call(() => lh().pixels.delete({ path: { provider } }));
  return changes;
}

// Query flags for plan: prune (blocks without a key) and pruneFields (settings the file leaves out).
const pruneQuery = () => (values.prune || values["prune-fields"] ? { ...(values.prune ? { prune: "true" } : {}), ...(values["prune-fields"] ? { pruneFields: "true" } : {}) } : undefined);
const warn = (res) => { if (res?.warnings?.length) process.stderr.write(renderWarnings(res.warnings) + "\n"); };

function renderQuery(draft) {
  const h = values.height;
  if (h && h !== "full" && !/^\d+$/.test(h)) die("--height is full or a number of pixels");
  return { draft: draft || undefined, width: values.width ? Number(values.width) : undefined, height: h === "full" ? "full" : h ? Number(h) : undefined,
    scheme: values.scheme, format: values.format ?? (/\.webp$/i.test(values.out ?? values.screenshot ?? "") ? "webp" : undefined), freeze: values["no-freeze"] ? false : undefined };
}
async function saveRender(id, draft, path) {
  let bytes;
  try { bytes = await lh().pages.render(decodeURIComponent(id), renderQuery(draft)); }
  catch (e) { if (e instanceof LinkyHubError) fail(e); die(e.message); }
  writeFileSync(path, bytes);
  return path;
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
  validate -f page.json [--schema live]
                                     check a spec offline against the bundled block, theme, profile, SEO and link-settings
                                     schemas (--schema live: fetch /block-types and /theme-schema instead); unknown fields only warn
  plan -f page.json [--prune] [--prune-fields]
                                     show what apply would change (--prune: remove blocks not in the file;
                                     --prune-fields: clear settings the file leaves out; null on a setting always clears it)
  apply -f page.json [--prune] [--prune-fields] [--draft] [--yes]
                                     make the page match (--draft: save as a draft and print a preview URL)
        [--screenshot out.png]       with --draft: also save a rendered image of the draft
        [--video-start s --video-duration s --video-width px --mute]   options for local videos in the spec
                                     Local files (./a.png, img/a.png, fonts, videos) in url/image/src/... fields are uploaded on apply,
                                     cached by content in .linkyhub/cache.json; a "videoOptions" object next to a video sets its options
                                     ({ start, duration, width, mute }, at any depth: reels items, link/cover videos, backgrounds).
                                     With ffmpeg on PATH, trims and videos over 200 MB are cut/scaled locally first.
                                     A long rate limit (e.g. 10 video uploads an hour) is waited out; Ctrl-C and re-run resumes.
  preview --consent accepted|rejected|undecided [--region eu|us|other] [-f page.json]
                                     which consent banner shows and which pixel scripts load or are blocked, from the spec's
                                     theme.components.pageSettings.consent and pixels (else the live page and /pixels)
  preview [--draft] [--page id] --out page.png [--width 390] [--height full|px] [--scheme light|dark] [--format png|webp] [--no-freeze]
  media upload <files…> [--json] [--video-*] [--mute]   upload files and print their URLs
  pixels list | set <provider> <id> [--extra json] | remove <provider>
                                     tracking pixels and consent tools on your main page; extra holds provider fields
                                     and category (analytics|marketing). A "pixels" array in page.json is synced by
                                     plan/apply (removals only with --prune) and written by pull.
  types [TYPE]                       list block types, or show one's settings schema

Your own domain
  proxy --platform nginx|cloudflare-worker|vercel|next|caddy --path /links [--write file]
  site check <url>                   check a proxied page (redirects, cookies, canonical); alias: proxy check
  site | site set <url>              show or set your page's address on your site (Pro)

Account and raw API
  login <api key> | logout | whoami
  status                             is the API up? latency and version; exits 1 when down
  get|post|put|patch|delete <path> [json]   any API call, e.g. linkyhub get /links
  docs                               API reference
  version, --version, -v             print the CLI and SDK versions

Add --json for machine-readable output, --debug to see the raw body of a non-JSON error.
Reads, and writes (always sent with an Idempotency-Key), retry 429/502/503/504 and network errors for up to ~90s.  API: ${BASE}`;

const argv = process.argv.slice(2);
const cmd = argv[0];
if (["--version", "-v", "-V", "version"].includes(cmd)) {
  const pkg = (u) => JSON.parse(readFileSync(u, "utf8")).version;
  let sdk = "unknown";
  try { sdk = pkg(new URL("../package.json", import.meta.resolve("@linkyhub/sdk"))); } catch {}
  out(`linkyhub ${pkg(new URL("./package.json", import.meta.url))} (@linkyhub/sdk ${sdk})`);
  process.exit(0);
}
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
  case "status": {
    const s = await new LinkyHub({ token: key() ?? "none", baseUrl: BASE }).status();
    out(values.json ? s : statusLines(s));
    if (!s.up) process.exit(1);
    break;
  }
  case "whoami": out(await api("GET", "/me")); break;
  case "get": case "post": case "put": case "patch": case "delete":
    if (!a[0]) die(`Usage: linkyhub ${cmd} <path> [json]`);
    out(await api(cmd, a[0], parseJson(a[1]))); break;
  case "site":
    if (a[0] === "check") { await siteCheck(a[1]); break; }
    if (a[0] === "set") { if (!a[1]) die("Usage: linkyhub site set <url>"); out(await api("PUT", "/site", { siteUrl: a[1] })); }
    else out(await api("GET", "/site"));
    break;

  case "pull": {
    const exported = await api("GET", `/pages/${encodeURIComponent(await pageId(values.page))}/export`);
    // A key without pages:read on /pixels (or an older server) still pulls the page.
    const px = values.page ? null : await lh().pixels.list().catch((e) => (process.stderr.write(c.yellow(`pixels not pulled: ${e.message}`) + "\n"), null));
    out(pullSpec(exported, specPixels(px?.pixels)));
    break;
  }

  case "pixels": {
    if (a[0] === "list" || !a[0]) {
      const res = await call(() => lh().pixels.list());
      if (values.json) { out(res); break; }
      const rows = specPixels(res?.pixels);
      out(rows.length ? rows.map((p) => `${p.provider.padEnd(16)} ${p.pixelId}${p.extra ? c.dim("  " + JSON.stringify(p.extra)) : ""}`).join("\n") : "No pixels connected.");
      out(c.dim(`\nProviders: ${pixelProviders.map((p) => p.provider).join(", ")}`));
    } else if (a[0] === "set") {
      const provider = a[1]?.toUpperCase();
      if (!provider || !a[2]) die("Usage: linkyhub pixels set <provider> <id> [--extra '{\"category\":\"analytics\"}']");
      if (!pixelProviders.some((p) => p.provider === provider)) die(`Unknown provider ${a[1]}. One of: ${pixelProviders.map((p) => p.provider).join(", ")}`);
      const extra = parseJson(values.extra);
      out(await call(() => lh().pixels.set({ path: { provider }, body: { pixelId: a[2], ...(extra ? { extra } : {}) } })));
    } else if (a[0] === "remove") {
      if (!a[1]) die("Usage: linkyhub pixels remove <provider>");
      out(await call(() => lh().pixels.delete({ path: { provider: a[1].toUpperCase() } })));
    } else die("Usage: linkyhub pixels list | set <provider> <id> [--extra json] | remove <provider>");
    break;
  }

  case "validate": {
    const { errors: errs, warnings } = await check(readSpec(values.file));
    if (values.json) out({ valid: !errs.length, errors: errs, warnings });
    else {
      if (warnings.length) process.stderr.write(yellowList(warnings) + "\n");
      out(errs.length ? c.red(`${errs.length} problem(s):\n  `) + errs.join("\n  ") : c.green("Valid."));
    }
    if (errs.length) process.exit(1);
    break;
  }

  case "plan": {
    const spec = await prepare(values.file, values.json, true);
    const id = encodeURIComponent(await pageId(values.page));
    const plan = await api("POST", `/pages/${id}/plan`, withoutPixels(spec), pruneQuery());
    const pixels = await syncPixels(pixelsOf(spec), false);
    out(values.json ? (pixels ? { ...plan, pixels } : plan) : renderPlan(plan));
    if (!values.json) warn(plan);
    break;
  }

  case "apply": {
    if (values.screenshot && !values.draft) die("--screenshot needs --draft");
    const id = encodeURIComponent(await pageId(values.page));
    if (!values.yes) {
      // Plan before uploading, so cancelling uploads nothing.
      const planned = await prepare(values.file, values.json, true);
      const plan = await api("POST", `/pages/${id}/plan`, withoutPixels(planned), pruneQuery());
      out(renderPlan(plan));
      warn(plan);
      const px = await syncPixels(pixelsOf(planned), false);
      if (!plan?.changes?.length && !px?.set.length && !px?.remove.length) break;
      if (!process.stdin.isTTY) die("Not a terminal; pass --yes to apply.");
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const ok = /^y(es)?$/i.test(await rl.question(`\n${values.draft ? "Save as draft" : "Apply and publish"}? [y/N] `));
      rl.close();
      if (!ok) die("Cancelled.");
    }
    const spec = await prepare(values.file, values.json);
    const pixels = await syncPixels(pixelsOf(spec), true);
    const res = await api("POST", `/pages/${id}/apply`, { spec: withoutPixels(spec), prune: !!values.prune, pruneFields: !!values["prune-fields"], draft: !!values.draft, publish: !values.draft });
    const shot = values.screenshot && await saveRender(id, true, values.screenshot);
    if (values.json) { out({ ...res, ...(shot ? { screenshot: shot } : {}), ...(pixels ? { pixels } : {}) }); break; }
    if (values.yes) { out(renderPlan(res)); warn(res); }
    out(c.green(`\n${appliedLine(res ?? {}, !!values.draft)}`));
    if (res?.previewUrl) out(`Preview: ${res.previewUrl}`);
    if (shot) out(`Screenshot: ${shot}`);
    // The server sends publishedAt only when this apply put something live.
    if (res?.publishedAt) out(`Published at ${res.publishedAt}`);
    break;
  }

  case "preview": {
    if (values.consent) {
      const spec = values.file ? readSpec(values.file) : pullSpec(await api("GET", `/pages/${encodeURIComponent(await pageId(values.page))}/export`));
      const pixels = spec.pixels ?? await livePixels();
      let r;
      try { r = consentPreview({ settings: spec.theme?.components?.pageSettings, pixels, choice: values.consent, region: values.region ?? "eu", providers: pixelProviders, cmpProvider, googleTags }); }
      catch (e) { die(e.message); }
      out(values.json ? r : renderConsentPreview(r));
      break;
    }
    if (!values.out) die("Usage: linkyhub preview [--draft] [--page id] --out page.png [--width 390] [--height full|px] [--scheme light|dark] [--format png|webp] [--no-freeze]");
    out(`Wrote ${await saveRender(encodeURIComponent(await pageId(values.page)), !!values.draft, values.out)}`);
    break;
  }

  case "media": {
    if (a[0] !== "upload" || !a[1]) die("Usage: linkyhub media upload <files…> [--json] [--video-start s --video-duration s --video-width px --mute]");
    const res = [];
    for (const f of a.slice(1)) {
      const p = resolve(f);
      res.push({ file: f, url: await uploadFile(p, uploadMethod(p) === "uploadVideo" ? videoFlags(values) : undefined) });
      if (!values.json) out(`${f}  ${res.at(-1).url}`);
    }
    if (values.json) out(res);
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
