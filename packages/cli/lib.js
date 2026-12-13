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
// Key order never matters (drafts come back from jsonb reordered); array order does.
const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

// Server kinds are `block.add`, `block.update`, `block.remove`, `block.move`, `theme`, `profile`, `seo`, `site`, `settings`; older ones were bare verbs.
const SIGN = { create: ["+", "green"], add: ["+", "green"], delete: ["-", "red"], remove: ["-", "red"], update: ["~", "yellow"], move: [">", "cyan"] };
const verb = (kind = "") => kind.split(".").pop();

/** Render `{ changes: [{ kind, key, type, before, after }] }` as a human diff. */
export function renderPlan({ changes = [] } = {}, col = c) {
  if (!changes.length) return "No changes. The page matches the spec.";
  const lines = [];
  const counts = { add: 0, change: 0, remove: 0, move: 0 };
  for (const ch of changes) {
    const [sign, colour] = SIGN[verb(ch.kind)] ?? ["~", "yellow"];
    const label = `${ch.key ?? "(page)"}${ch.type ? ` ${col.dim(ch.type)}` : ""}`;
    const before = flat(ch.before ?? {}), after = flat(ch.after ?? {});
    const fields = [];
    if (sign === "+") for (const [k, v] of Object.entries(after)) fields.push(col.green(`    + ${k}: ${show(v)}`));
    else if (sign === "~")
      for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (canon(before[k]) === canon(after[k])) continue;
        fields.push(`    ${col.yellow("~")} ${k}: ${col.red(show(before[k]))} ${col.dim("→")} ${col.green(show(after[k]))}`);
      }
    // A "~" whose fields all compare equal is no change: no header, not counted.
    if (sign === "~" && !fields.length && (ch.before || ch.after)) continue;
    lines.push(col[colour](`${sign} ${ch.kind} `) + label, ...fields);
    counts[{ "+": "add", "-": "remove", ">": "move" }[sign] ?? "change"]++;
  }
  if (!lines.length) return "No changes. The page matches the spec.";
  lines.push("", `Plan: ${counts.add} to add, ${counts.change} to change, ${counts.remove} to remove, ${counts.move} to move.`);
  return lines.join("\n");
}

/** What to print after apply: the revision the server gave, never a bare "?". */
// Live: only this apply's own revision and publish time, never the page's older publishedAt.
export function appliedLine(res = {}, draft = false) {
  if (!draft) {
    if (res.revisionId == null) return res.publishedAt ? "Published" : "Nothing changed; nothing published.";
    return `Applied (revision ${res.revisionId}${res.revisionCreatedAt ? `, created ${res.revisionCreatedAt}` : ""})`;
  }
  const rev = res.draftRevision ?? res.draftUpdatedAt ?? res.draftId ?? res.revisionId;
  if (rev != null) return `Draft saved (${res.draftUpdatedAt === rev ? "updated" : "revision"} ${rev})`;
  return res.previewUrl ? `Draft saved: ${res.previewUrl}` : "Draft saved";
}

/** Plan/apply warnings, one line each: look warnings ({code, key, width}) and draft left-outs ({path}). */
export function renderWarnings(warnings = [], col = c) {
  return warnings.map((w) => col.yellow(`! ${w.code ? `${w.code} ${w.key ?? ""}${w.width ? ` @${w.width}px` : ""}` : w.path}: ${w.message ?? ""}`)).join("\n");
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

const FONT = ["woff2", "woff", "ttf", "otf"], VIDEO = ["mp4", "webm", "mov"];
const MEDIA = new Set([...FONT, ...VIDEO, "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico"]);

/** Which SDK upload a local file needs, by extension: fonts and videos have their own endpoints. */
export function uploadMethod(path) {
  const ext = path.split(".").pop().toLowerCase();
  if (FONT.includes(ext)) return "uploadFont";
  if (VIDEO.includes(ext)) return "uploadVideo";
  return "uploadMedia";
}

// Any string that names an existing file with a media extension: ./a.png, a.png, img/a.png, /abs/a.png, ~/a.png, file:///a.png.
function localFile(v, base) {
  if (typeof v !== "string" || v.length > 1024 || /^[a-z][a-z0-9+.-]*:/i.test(v) && !v.startsWith("file:")) return null;
  if (!MEDIA.has(v.split("?")[0].split(".").pop().toLowerCase())) return null;
  const p = v.startsWith("file:") ? new URL(v).pathname : v.startsWith("~/") ? join(homedir(), v.slice(2)) : resolve(base, v);
  try { return statSync(p).isFile() ? p : null; } catch { return null; }
}

/** `--video-*` flags as SDK video options (only the ones given). */
export function videoFlags(v) {
  const o = {};
  if (v["video-start"] != null) o.start = Number(v["video-start"]);
  if (v["video-duration"] != null) o.duration = Number(v["video-duration"]);
  if (v["video-width"] != null) o.width = Number(v["video-width"]);
  if (v.mute) o.mute = true;
  return o;
}

/**
 * Replace local file paths in file/URL fields (keys ending url, src, image, avatar, poster, font, file, logo, icon, emoji; .svg icons included) of the spec with uploaded URLs. `upload(path, videoOptions) → url` is only called for
 * content not already in the cache. Video options come from a sibling `videoOptions` object (dropped from the output) over `video`.
 * With `dryRun`, nothing is uploaded: cache hits are swapped, the rest become placeholder URLs and are returned in `pending`.
 */
// Only fields whose key names a file or URL can hold a local path; a title "logo.png" stays text.
const FILE_KEY = /(url|Url|src|image|Image|avatar|poster|Poster|font|Font|file|File|logo|Logo|icon|Icon|Emoji)$/

export async function uploadLocalFiles(spec, { base, cache, upload, log = () => {}, dryRun = false, video = {}, pending = [] }) {
  const walk = async (v, opts, key = "") => {
    if (Array.isArray(v)) { const out = []; for (const x of v) out.push(await walk(x, opts, key)); return out; }
    if (v && typeof v === "object") {
      const o = v.videoOptions && typeof v.videoOptions === "object" ? { ...opts, ...v.videoOptions } : opts;
      const out = {};
      for (const [k, x] of Object.entries(v)) if (k !== "videoOptions" || o === opts) out[k] = await walk(x, o, k);
      return out;
    }
    const p = FILE_KEY.test(key) && localFile(v, base);
    if (!p) return v;
    const isVideo = uploadMethod(p) === "uploadVideo";
    const hash = sha256(readFileSync(p)) + (isVideo && Object.keys(opts).length ? ":" + JSON.stringify(opts) : "");
    let url = cache.get(hash);
    if (url) return url;
    if (dryRun) { if (!pending.includes(p)) pending.push(p); return `https://linkyhub.net/pending-upload/${encodeURIComponent(p.split(/[\\/]/).pop())}`; }
    url = await upload(p, isVideo ? opts : undefined);
    cache.set(hash, url);
    log(`uploaded ${v} → ${url}`);
    return url;
  };
  const out = await walk(spec, video);
  return out;
}

/** The spec without any `videoOptions` (at any depth): what validation and the server see. */
export function stripVideoOptions(v) {
  if (Array.isArray(v)) return v.map(stripVideoOptions);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "videoOptions").map(([k, x]) => [k, stripVideoOptions(x)]));
}

/** The line printed while waiting out a long 429: "Rate limited: 10 video uploads per hour; waiting 1520s (…)". */
export function rateLimitLine(body, retryAfter) {
  const l = body?.limit;
  const w = l?.windowSeconds;
  const per = w === 3600 ? "hour" : w === 60 ? "minute" : w ? `${w}s` : null;
  const what = l ? `${l.max} ${l.scope}${per ? ` per ${per}` : ""}` : "too many requests";
  return `Rate limited: ${what}; waiting ${retryAfter}s (Ctrl-C to stop, re-run later resumes from cache)`;
}

/** Server cap for one video upload (POST /media/videos). */
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

/**
 * Trim/scale a video locally with ffmpeg when it is over the server cap or has trim options, so less is sent.
 * Only with ffmpeg on PATH (`has()`); otherwise the original goes up and the server applies the options.
 * Returns the file to upload and the options still to send (only width once trimmed here, so the server keeps that size).
 */
export async function prepareVideo(path, opts = {}, { size, has, run, tmp }) {
  const trim = opts.start != null || opts.duration != null;
  if (!(size > MAX_VIDEO_BYTES || trim) || !(await has())) return { path, opts };
  const out = join(tmp, `${sha256(path + JSON.stringify(opts))}.mp4`);
  const w = opts.width ?? 720;
  const args = ["-y", "-v", "error", ...(opts.start != null ? ["-ss", String(opts.start)] : []), "-i", path, ...(opts.duration != null ? ["-t", String(opts.duration)] : []),
    "-vf", `scale='if(gt(iw,ih),min(${w},iw),-2)':'if(gt(iw,ih),-2,min(${w},ih))'`, ...(opts.mute ? ["-an"] : ["-c:a", "aac"]),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out];
  await run("ffmpeg", args);
  return { path: out, opts: opts.width ? { width: opts.width } : {} };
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

// An API error as the CLI prints it. A JSON error body goes to stdout as before; anything else (a proxy's HTML page)
// is one line on stderr, the raw body only with --debug. --json makes that line {"error","status","retryable"}.
export function errorOutput(e, { json = false, debug = false } = {}) {
  if (e.body && typeof e.body === "object") return { stdout: e.body, stderr: [] };
  const stderr = [json ? JSON.stringify({ error: e.code, status: e.status, retryable: !!e.retryable }) : `linkyhub: ${e.message}.${e.retryable ? " Try again shortly." : ""}`];
  if (debug && e.body) stderr.push(String(e.body));
  return { stderr };
}

/** One stderr line before an automatic retry; a JSON line under --json, so stdout stays clean either way. */
export function retryLine({ delay, status, error }, json = false) {
  const secs = Math.max(1, Math.round(delay / 1000));
  if (json) return JSON.stringify({ retrying: { inSeconds: secs, status: status ?? null, error: error?.message ?? null } });
  return `retrying in ${secs}s (${status ?? error?.message ?? "network error"})…`;
}

/** `linkyhub status` output from client.status(). */
export function statusLines(s) {
  const head = `${s.up ? "up" : "down"}  ${s.status || "no response"}  ${s.latencyMs} ms${s.apiVersion ? `  API ${s.apiVersion}` : ""}`;
  const checks = Object.entries(s.body?.checks ?? {}).map(([k, v]) => `  ${k}: ${v.status}${v.latencyMs != null ? ` (${v.latencyMs} ms)` : ""}`);
  return [head, ...checks, ...(s.body?.error ? [`  ${s.body.error}`] : [])].join("\n");
}

/** What pull writes: the export without top-level nulls (validate and apply treat absent as unset), plus pixels when given. */
export function pullSpec(exported, pixels) {
  const spec = Object.fromEntries(Object.entries(exported ?? {}).filter(([, v]) => v !== null));
  return pixels?.length ? { ...spec, pixels } : spec;
}

/** GET /pixels rows as spec entries: active ones only, `extra` only when set. */
export const specPixels = (rows = []) =>
  rows.filter((r) => r.isActive !== false).map(({ provider, pixelId, extra }) => ({ provider, pixelId, ...(extra && Object.keys(extra).length ? { extra } : {}) }));

/** Pixel calls to make the page match the spec: set what is new or changed; remove the rest only with prune. */
export function pixelChanges(current, desired, prune = false) {
  const have = new Map(current.map((p) => [p.provider, p]));
  const want = new Set(desired.map((p) => p.provider));
  return {
    set: desired.filter((p) => { const h = have.get(p.provider); return !h || h.pixelId !== p.pixelId || canon(h.extra ?? {}) !== canon(p.extra ?? {}); }),
    remove: prune ? current.filter((p) => !want.has(p.provider)).map((p) => p.provider) : [],
  };
}

export function renderPixelChanges({ set, remove }, current, col = c) {
  const had = new Set(current.map((p) => p.provider));
  return [
    ...set.map((p) => had.has(p.provider) ? col.yellow(`~ pixel ${p.provider}`) + ` ${p.pixelId}` : col.green(`+ pixel ${p.provider}`) + ` ${p.pixelId}`),
    ...remove.map((p) => col.red(`- pixel ${p}`)),
  ].join("\n");
}

const REGIONS = { eu: "eu", us: "us_states", other: "other" };
/**
 * Which consent banner and pixel scripts a visitor would get, mirroring Linky Hub's TrackingPixels/ConsentGate and
 * consentModeFor. `choice`: the visitor's answer (accepted | rejected | undecided). `providers`: pixelProviders from the SDK.
 */
export function consentPreview({ settings = {}, pixels = [], choice = "undecided", region = "eu", providers, cmpProvider = {}, googleTags = [] }) {
  if (!["accepted", "rejected", "undecided"].includes(choice)) throw new Error("--consent is accepted, rejected or undecided");
  if (!REGIONS[region]) throw new Error("--region is eu, us or other");
  const meta = new Map(providers.map((p) => [p.provider, p]));
  const consent = settings.consent;
  const cat = (p) => (["analytics", "marketing"].includes(p.extra?.category) ? p.extra.category : meta.get(p.provider)?.category ?? "marketing");
  const tracked = pixels.filter((p) => meta.get(p.provider)?.kind !== "cmp");
  const notes = [];
  let mode = "none";
  const result = (banner, load, why) => ({
    region, choice, mode, banner,
    load: load.map((p) => ({ provider: p.provider, category: cat(p), why: why(p) })),
    blocked: tracked.filter((p) => !load.includes(p)).map((p) => ({ provider: p.provider, category: cat(p) })),
    notes,
  });
  if (!tracked.length) return (notes.push("No tracking pixels: nothing third-party loads and no banner is shown."), result(null, [], () => ""));
  if (!consent) return result(null, tracked, () => "no consent settings");
  // consentModeFor
  const tool = consent.provider ?? "builtin";
  if (consent.mode === "banner" || tool !== "builtin") {
    const other = consent.otherMode ?? (consent.regions === "all" ? "opt-in" : "none");
    mode = region === "eu" ? consent.euMode ?? "opt-in" : region === "us" ? consent.usMode ?? other : other;
  }
  const provider = mode === "none" ? "none" : mode === "opt-out" && tool === "builtin" ? "optout" : tool;
  const ALL = { analytics: true, marketing: true }, NONE = { analytics: false, marketing: false };
  const stored = choice === "accepted" ? ALL : choice === "rejected" ? NONE : null;
  const cmp = !["none", "builtin", "optout"].includes(provider);
  // A CMP gates on its current state, defaults included: before a choice it grants in opt-out regions and denies in opt-in ones.
  let grants = provider === "none" ? ALL : provider === "optout" ? stored ?? ALL : cmp && !stored && mode === "opt-out" ? ALL : stored;
  let banner = provider === "builtin" && !grants ? "builtin" : null;
  if (cmp) {
    const row = cmpProvider[provider];
    const connected = row && pixels.some((p) => p.provider === row);
    if (provider === "tcf") banner = "tcf (the page's own IAB TCF CMP)";
    else if (connected) banner = `${provider} (its own banner)`;
    else {
      notes.push(`Consent tool ${provider} is chosen but ${row ?? "its connector"} is not connected: it never answers` + (mode === "opt-out" ? `, so after cmpTimeoutMs (${consent.cmpTimeoutMs ?? 3000}ms) the opt-out fallback loads everything.` : ", so gated pixels never load."));
      grants = mode === "opt-out" ? ALL : null;
    }
    if (choice === "undecided" && (connected || provider === "tcf")) notes.push(`Undecided: shown is ${provider}'s default for an ${mode} region (${mode === "opt-out" ? "granted" : "denied"}); the tool's own config decides at runtime.`);
  }
  if (provider === "optout" && choice === "undecided") notes.push("Opt-out region: pixels load until the visitor refuses.");
  if (consent.respectGpc) notes.push("respectGpc is on: a visitor sending GPC/DNT is treated as rejecting " + (consent.gpcScope === "all" ? "everything." : "marketing."));
  const early = earlyOf();
  const why = (p) => p.provider === "LUCIDA" && early.includes(p) ? (grants?.analytics ? "analytics granted" : "cookieless until analytics is granted") : early.includes(p) ? "Google Consent Mode (no cookies until granted)" : `${cat(p)} granted`;
  return result(banner, [...early, ...(grants ? tracked.filter((p) => !early.includes(p) && grants[cat(p)]) : [])], why);

  function earlyOf() {
    if (mode === "none") return [];
    const tags = consent.googleConsentMode === false ? [] : consent.googleMode === "advanced" ? googleTags : ["GA4"];
    return tracked.filter((p) => tags.includes(p.provider) || (consent.lucidaMode === "cookieless" && p.provider === "LUCIDA"));
  }
}

export function renderConsentPreview(r, col = c) {
  return [
    `Region ${r.region}, visitor ${r.choice}, consent model ${r.mode}`,
    `Banner: ${r.banner ? col.yellow(`shown (${r.banner})`) : "not shown"}`,
    ...(r.load.length ? r.load.map((p) => col.green(`  load    ${p.provider}`) + col.dim(`  ${p.why}`)) : ["  (no pixel scripts load)"]),
    ...r.blocked.map((p) => col.red(`  blocked ${p.provider}`) + col.dim(`  ${p.category} not granted`)),
    ...r.notes.map((n) => col.dim(`  note: ${n}`)),
  ].join("\n");
}
