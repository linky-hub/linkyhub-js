// Pure helpers for the CLI (tested in test/). No network here except via the functions passed in.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const c = { green: paint(32), red: paint(31), yellow: paint(33), cyan: paint(36), dim: paint(2), bold: paint(1) };

// Flatten to dot paths so an update shows only the fields that moved.
function flat(v, p = "", out = {}) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) flat(x, p ? `${p}.${k}` : k, out);
    if (!Object.keys(v).length && p) out[p] = v;
  } else if (p) out[p] = v;
  return out;
}
const show = (v) => (v === undefined ? "(unset)" : JSON.stringify(v));

const SIGN = { create: ["+", "green"], add: ["+", "green"], delete: ["-", "red"], remove: ["-", "red"], update: ["~", "yellow"], move: [">", "cyan"] };

/** Render `{ changes: [{ kind, key, type, before, after }] }` as a human diff. */
export function renderPlan({ changes = [] } = {}, col = c) {
  if (!changes.length) return "No changes. The page matches the spec.";
  const lines = [];
  const counts = { add: 0, change: 0, remove: 0 };
  for (const ch of changes) {
    const [sign, colour] = SIGN[ch.kind] ?? ["*", "cyan"];
    const label = `${ch.key ?? "(page)"}${ch.type ? ` ${col.dim(ch.type)}` : ""}`;
    lines.push(col[colour](`${sign} ${ch.kind} `) + label);
    if (sign === "+") counts.add++;
    else if (sign === "-") counts.remove++;
    else counts.change++;
    const before = flat(ch.before ?? {}), after = flat(ch.after ?? {});
    if (sign === "+") for (const [k, v] of Object.entries(after)) lines.push(col.green(`    + ${k}: ${show(v)}`));
    else if (sign === "~" || sign === "*")
      for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (JSON.stringify(before[k]) === JSON.stringify(after[k])) continue;
        lines.push(`    ${col.yellow("~")} ${k}: ${col.red(show(before[k]))} ${col.dim("→")} ${col.green(show(after[k]))}`);
      }
  }
  lines.push("", `Plan: ${counts.add} to add, ${counts.change} to change, ${counts.remove} to remove.`);
  return lines.join("\n");
}

/** Content-hash cache of uploaded files: `.linkyhub/cache.json` → `{ uploads: { sha256: url } }`. */
export function openCache(dir) {
  const file = join(dir, ".linkyhub", "cache.json");
  let data = { uploads: {} };
  try { data = { uploads: {}, ...JSON.parse(readFileSync(file, "utf8")) }; } catch {}
  return {
    get: (hash) => data.uploads[hash],
    set(hash, url) {
      data.uploads[hash] = url;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
    },
  };
}
export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** Which SDK upload a local file needs, by extension: fonts and videos have their own endpoints. */
export function uploadMethod(path) {
  const ext = path.split(".").pop().toLowerCase();
  if (["woff2", "woff", "ttf", "otf"].includes(ext)) return "uploadFont";
  if (["mp4", "webm"].includes(ext)) return "uploadVideo";
  return "uploadMedia";
}

const LOCAL = /^(\.{1,2}\/|\/|~\/|file:)/;
function localFile(v, base) {
  if (typeof v !== "string" || !LOCAL.test(v)) return null;
  const p = v.startsWith("file:") ? new URL(v).pathname : v.startsWith("~/") ? join(homedir(), v.slice(2)) : resolve(base, v);
  try { return statSync(p).isFile() ? p : null; } catch { return null; }
}

/**
 * Replace local file paths anywhere in the spec (profile.avatar, image/video/poster settings, backgrounds, theme.typography fonts) with
 * uploaded URLs. `upload(path) → url` is only called for content not already in the cache.
 */
export async function uploadLocalFiles(spec, { base, cache, upload, log = () => {} }) {
  const walk = async (v) => {
    if (Array.isArray(v)) return Promise.all(v.map(walk));
    if (v && typeof v === "object") {
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = await walk(x);
      return out;
    }
    const p = localFile(v, base);
    if (!p) return v;
    const hash = sha256(readFileSync(p));
    let url = cache.get(hash);
    if (!url) {
      log(`uploading ${v}`);
      url = await upload(p);
      cache.set(hash, url);
    }
    return url;
  };
  return walk(spec);
}

/** Client-side checks of a proxied page: redirects that leave the path, cookies, canonical. */
export async function checkProxy(url, fetchImpl = fetch) {
  const u = new URL(url);
  const path = u.pathname.replace(/\/$/, "");
  const problems = [], notes = [];
  for (const target of [u.href.replace(/\/$/, ""), u.href.replace(/\/?$/, "/")]) {
    let res;
    try { res = await fetchImpl(target, { redirect: "manual" }); } catch (e) { problems.push(`${target}: ${e.message}`); continue; }
    notes.push(`${target} → ${res.status}`);
    const loc = res.headers.get("location");
    if (loc) {
      const to = new URL(loc, target);
      if (to.origin !== u.origin || !(to.pathname === path || to.pathname.startsWith(path + "/")))
        problems.push(`${target} redirects to ${to.href}, outside ${u.origin}${path}`);
    }
    if (res.headers.get("set-cookie")) problems.push(`${target} sets a cookie (proxied pages should not; it may leak or break caching)`);
    if (res.status === 200 && (res.headers.get("content-type") ?? "").includes("html")) {
      const html = await res.text();
      const m = html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i);
      const href = m?.[0].match(/href=["']([^"']+)/i)?.[1];
      if (!href) problems.push(`${target} has no <link rel="canonical">`);
      else if (!new URL(href, target).href.startsWith(u.origin + path)) problems.push(`${target} canonical is ${href}, not under ${u.origin}${path}`);
      else notes.push(`canonical ${href}`);
    } else await res.body?.cancel?.();
  }
  return { ok: problems.length === 0, problems, notes };
}
