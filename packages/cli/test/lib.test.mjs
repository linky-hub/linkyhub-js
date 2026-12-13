import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uploadMethod, renderPlan, renderWarnings, appliedLine, videoFlags, openCache, uploadLocalFiles, sha256, checkProxy, stripVideoOptions, rateLimitLine, prepareVideo, MAX_VIDEO_BYTES } from "../lib.js";
import { validateSpec } from "@linkyhub/sdk";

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
  assert.match(out, /Plan: 1 to add, 1 to change, 1 to remove, 0 to move\./);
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

test("local SVG icons in icon slots (items, chips, click burst) are uploaded as media", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  mkdirSync(join(dir, "icons"));
  writeFileSync(join(dir, "icons/ebay.svg"), "<svg/>");
  const uploads = [];
  const upload = async (p) => (uploads.push(p), "https://cdn/ebay.svg");
  const spec = { blocks: [{ settings: { items: [{ title: "eBay", icon: "./icons/ebay.svg" }, { title: "Star", icon: "star" }], clickEmoji: "./icons/ebay.svg" } }] };
  const out = await uploadLocalFiles(spec, { base: dir, cache: openCache(dir), upload });
  assert.equal(uploadMethod("icons/ebay.svg"), "uploadMedia");
  assert.equal(out.blocks[0].settings.items[0].icon, "https://cdn/ebay.svg");
  assert.equal(out.blocks[0].settings.items[1].icon, "star");
  assert.equal(out.blocks[0].settings.clickEmoji, "https://cdn/ebay.svg");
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

test("uploadMethod routes fonts and videos to their endpoints", () => {
  assert.equal(uploadMethod("/a/Brand.WOFF2"), "uploadFont");
  assert.equal(uploadMethod("x.otf"), "uploadFont");
  assert.equal(uploadMethod("clip.mp4"), "uploadVideo");
  assert.equal(uploadMethod("bg.webm"), "uploadVideo");
  assert.equal(uploadMethod("poster.jpg"), "uploadMedia");
});

test("fonts in theme.typography and videos/posters in blocks are found and cached", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  for (const f of ["brand.woff2", "clip.mp4", "poster.jpg"]) writeFileSync(join(dir, f), f);
  const seen = [];
  const spec = { theme: { typography: { headingFont: { url: "./brand.woff2" } }, background: { videoUrl: "./clip.mp4" } }, blocks: [{ settings: { url: "./clip.mp4", posterUrl: "./poster.jpg" } }] };
  const out = await uploadLocalFiles(spec, { base: dir, cache: openCache(dir), upload: async (p) => (seen.push(uploadMethod(p)), `https://cdn/${seen.length}`) });
  assert.deepEqual(seen.sort(), ["uploadFont", "uploadMedia", "uploadVideo"]);
  assert.match(out.theme.typography.headingFont.url, /^https:\/\/cdn\//);
  assert.equal(out.theme.background.videoUrl, out.blocks[0].settings.url);
});

test("renderPlan counts the server's dotted change kinds", () => {
  const out = renderPlan({ changes: [
    { kind: "block.add", key: "hero", type: "IMAGE", after: { settings: { imageUrl: "https://x/a.png" } } },
    { kind: "block.add", key: "shop", type: "LINK", after: {} },
    { kind: "block.update", key: "bio", type: "TEXT", before: { settings: { content: "a" } }, after: { settings: { content: "b" } } },
    { kind: "block.remove", key: "old", type: "LINK", before: {} },
    { kind: "block.move", key: "bio", before: { position: 3 }, after: { position: 1 } },
    { kind: "theme", before: { colors: { bg: "#000" } }, after: { colors: { bg: "#fff" } } },
    { kind: "profile", before: { displayName: "A" }, after: { displayName: "B" } },
    { kind: "seo", before: {}, after: { title: "T" } },
    { kind: "site", before: {}, after: { siteUrl: "https://a.com/links" } },
    { kind: "settings", before: { sensitive: false }, after: { sensitive: true } },
  ] }, plain);
  assert.match(out, /Plan: 2 to add, 6 to change, 1 to remove, 1 to move\./);
  assert.match(out, /- block\.remove old/);
  assert.match(out, /~ colors\.bg: "#000" → "#fff"/);
});

test("appliedLine never prints a bare ?", () => {
  assert.equal(appliedLine({ draftRevision: 7 }, true), "Draft saved (revision 7)");
  assert.equal(appliedLine({ draftUpdatedAt: "2026-12-11T10:00:00Z" }, true), "Draft saved (updated 2026-12-11T10:00:00Z)");
  assert.equal(appliedLine({ previewUrl: "https://p" }, true), "Draft saved: https://p");
  assert.equal(appliedLine({ revisionId: "r1", revisionCreatedAt: "2026-12-11T10:00:00Z", publishedAt: "2026-12-11T10:00:00Z" }), "Applied (revision r1, created 2026-12-11T10:00:00Z)");
  assert.equal(appliedLine({ revisionId: null }), "Nothing changed; nothing published.");
  assert.doesNotMatch(appliedLine({}, true), /\?/);
});

test("bare and nested relative paths in any field upload; urls, plain text and non-media files do not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  mkdirSync(join(dir, "img"));
  for (const f of ["img/logo.png", "og.jpg", "notes.txt", "clip.mp4"]) writeFileSync(join(dir, f), f);
  const calls = [];
  const upload = async (p, o) => (calls.push([p.slice(dir.length), o]), `https://cdn/${calls.length}`);
  const spec = {
    seo: { image: "og.jpg" },
    blocks: [{ settings: { layers: [{ url: "img/logo.png" }], logos: [{ imageUrl: "./img/logo.png" }], text: "notes.txt", link: "https://a.com/x.png", title: "logo.png",
      videoUrl: "./clip.mp4", videoOptions: { start: 2, duration: 5 } } }],
  };
  const out = await uploadLocalFiles(spec, { base: dir, cache: openCache(dir), upload, video: { mute: true } });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.find(([p]) => p === "/clip.mp4")[1], { mute: true, start: 2, duration: 5 });
  const s = out.blocks[0].settings;
  assert.equal(s.layers[0].url, s.logos[0].imageUrl);
  assert.match(out.seo.image, /^https:\/\/cdn\//);
  assert.equal(s.text, "notes.txt");
  assert.equal(s.link, "https://a.com/x.png");
  assert.equal(s.title, "logo.png"); // no such file next to the spec
  assert.equal("videoOptions" in s, false);
});

test("a text field naming an existing file stays text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  writeFileSync(join(dir, "logo.png"), "L");
  const out = await uploadLocalFiles({ title: "logo.png", logo: "logo.png", note: "./logo.png" }, { base: dir, cache: openCache(dir), upload: async () => "https://cdn/l" });
  assert.deepEqual(out, { title: "logo.png", logo: "https://cdn/l", note: "./logo.png" });
});

test("dryRun uploads nothing, uses cache hits and lists the rest", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  writeFileSync(join(dir, "a.png"), "A");
  writeFileSync(join(dir, "b.png"), "B");
  const cache = openCache(dir);
  cache.set(sha256("A"), "https://cdn/a");
  const pending = [];
  const out = await uploadLocalFiles({ imageUrl: "a.png", posterUrl: "./b.png", src: "b.png" }, { base: dir, cache, dryRun: true, pending, upload: () => assert.fail("uploaded") });
  assert.equal(out.imageUrl, "https://cdn/a");
  assert.deepEqual(pending, [join(dir, "b.png")]);
  assert.match(out.posterUrl, /pending-upload\/b\.png$/);
});

test("videoFlags keeps only given flags", () => {
  assert.deepEqual(videoFlags({ "video-start": "1.5", "video-width": "720", mute: true }), { start: 1.5, width: 720, mute: true });
  assert.deepEqual(videoFlags({}), {});
});

test("renderWarnings prints look warnings and draft left-outs", () => {
  const out = renderWarnings([{ code: "title_truncated", key: "shop", width: 390, message: "ends in …" }, { path: "site", message: "Not saved" }], plain);
  assert.equal(out, "! title_truncated shop @390px: ends in …\n! site: Not saved");
});

test("videoOptions in VIDEO_REELS items: stripped before validation, used per file, part of the cache key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-vo-"));
  writeFileSync(join(dir, "a.mp4"), "A");
  const spec = { blocks: [{ key: "r", type: "VIDEO_REELS", settings: { items: [
    { videoUrl: "./a.mp4", videoOptions: { start: 2, duration: 5 } },
    { videoUrl: "./a.mp4", videoOptions: { mute: true } },
  ] } }], profile: { coverVideoUrl: "./a.mp4", videoOptions: { width: 480 } } };
  const clean = stripVideoOptions(spec);
  assert.equal(JSON.stringify(clean).includes("videoOptions"), false);
  assert.deepEqual(validateSpec(clean).filter((e) => e.includes("videoOptions")), []);
  const seen = [];
  const out = await uploadLocalFiles(spec, { base: dir, cache: openCache(dir), upload: async (p, o) => (seen.push(o), `https://cdn/${seen.length}`) });
  assert.deepEqual(seen, [{ start: 2, duration: 5 }, { mute: true }, { width: 480 }]);
  assert.equal(JSON.stringify(out).includes("videoOptions"), false);
  assert.deepEqual(out.blocks[0].settings.items.map((i) => i.videoUrl), ["https://cdn/1", "https://cdn/2"]);
});

test("rateLimitLine names the limit and the wait", () => {
  assert.equal(
    rateLimitLine({ limit: { max: 10, windowSeconds: 3600, scope: "video uploads" } }, 1520),
    "Rate limited: 10 video uploads per hour; waiting 1520s (Ctrl-C to stop, re-run later resumes from cache)",
  );
});

test("prepareVideo trims locally only with ffmpeg, and only when needed", async () => {
  const calls = [];
  const run = async (cmd, args) => calls.push([cmd, args]);
  const yes = async () => true, no = async () => false;
  assert.deepEqual(await prepareVideo("a.mp4", { start: 1 }, { size: 10, has: no, run, tmp: "/t" }), { path: "a.mp4", opts: { start: 1 } });
  assert.deepEqual(await prepareVideo("a.mp4", { width: 480 }, { size: 10, has: yes, run, tmp: "/t" }), { path: "a.mp4", opts: { width: 480 } });
  assert.equal(calls.length, 0);
  const r = await prepareVideo("a.mp4", { start: 1, duration: 4, mute: true, width: 480 }, { size: 10, has: yes, run, tmp: "/t" });
  assert.deepEqual(r.opts, { width: 480 });
  assert.ok(r.path.startsWith("/t/") && r.path.endsWith(".mp4"));
  const args = calls[0][1];
  assert.equal(calls[0][0], "ffmpeg");
  assert.deepEqual(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 2), ["-ss", "1"]);
  assert.deepEqual(args.slice(args.indexOf("-t"), args.indexOf("-t") + 2), ["-t", "4"]);
  assert.ok(args.includes("-an"));
  await prepareVideo("big.mp4", {}, { size: MAX_VIDEO_BYTES + 1, has: yes, run, tmp: "/t" });
  assert.equal(calls.length, 2);
});

import { errorOutput, retryLine, statusLines } from "../lib.js";
import { LinkyHub } from "@linkyhub/sdk";

const html502 = async () => {
  const fetch = async () => new Response("<!DOCTYPE html><html><body>Bad gateway</body></html>", { status: 502, headers: { server: "cloudflare" } });
  return new LinkyHub({ token: "t", fetch, maxRetries: 0 }).raw("GET", "/me").catch((e) => e);
};

test("errorOutput: an HTML 502 is one stderr line, nothing on stdout; raw body only with --debug", async () => {
  const e = await html502();
  const o = errorOutput(e);
  assert.equal(o.stdout, undefined);
  assert.deepEqual(o.stderr, ["linkyhub: 502 Bad Gateway from https://linkyhub.net/api/v3/me (Cloudflare; the API is down or deploying). Try again shortly."]);
  assert.equal(errorOutput(e, { debug: true }).stderr[1], "<!DOCTYPE html><html><body>Bad gateway</body></html>");
});

test("errorOutput --json: {error,status,retryable} on stderr; JSON API errors still print their body", async () => {
  assert.deepEqual(errorOutput(await html502(), { json: true }).stderr.map((l) => JSON.parse(l)), [{ error: "bad_gateway", status: 502, retryable: true }]);
  const body = { error: "not_found", message: "No such page" };
  assert.deepEqual(errorOutput({ status: 404, code: "not_found", body }), { stdout: body, stderr: [] });
});

test("retryLine and statusLines", () => {
  assert.equal(retryLine({ delay: 4200, status: 502 }), "retrying in 4s (502)…");
  assert.deepEqual(JSON.parse(retryLine({ delay: 4200, status: 502 }, true)), { retrying: { inSeconds: 4, status: 502, error: null } });
  assert.equal(statusLines({ up: true, status: 200, latencyMs: 80, apiVersion: "3.0.0", body: { checks: { database: { status: "ok", latencyMs: 2 } } } }), "up  200  80 ms  API 3.0.0\n  database: ok (2 ms)");
  assert.equal(statusLines({ up: false, status: 0, latencyMs: 5, apiVersion: null, body: { error: "fetch failed" } }), "down  no response  5 ms\n  fetch failed");
});

import { pullSpec, specPixels, pixelChanges, consentPreview } from "../lib.js";
import { pixelProviders, cmpProvider, googleTags } from "@linkyhub/sdk";

test("pull drops null top-level fields and adds active pixels; the result validates", () => {
  const spec = pullSpec({ linkSettings: null, seo: null, blocks: [] }, specPixels([{ provider: "META", pixelId: "1", extra: {}, isActive: true }, { provider: "X", pixelId: "o1", isActive: false }]));
  assert.deepEqual(spec, { blocks: [], pixels: [{ provider: "META", pixelId: "1" }] });
  assert.deepEqual(validateSpec(spec), []);
  assert.deepEqual(pullSpec({ blocks: [] }, []), { blocks: [] });
});

test("pixelChanges sets new/changed pixels and removes only with prune", () => {
  const cur = [{ provider: "META", pixelId: "1" }, { provider: "GA4", pixelId: "G-1", extra: { category: "analytics" } }, { provider: "X", pixelId: "o1" }];
  const want = [{ provider: "META", pixelId: "1" }, { provider: "GA4", pixelId: "G-1", extra: { category: "marketing" } }, { provider: "TIKTOK", pixelId: "T" }];
  assert.deepEqual(pixelChanges(cur, want).set.map((p) => p.provider), ["GA4", "TIKTOK"]);
  assert.deepEqual(pixelChanges(cur, want).remove, []);
  assert.deepEqual(pixelChanges(cur, want, true).remove, ["X"]);
});

const preview = (consent, choice, region, pixels = [{ provider: "META", pixelId: "1" }, { provider: "GA4", pixelId: "G-1" }, { provider: "PLAUSIBLE", pixelId: "a.com" }]) =>
  consentPreview({ settings: consent === undefined ? {} : { consent }, pixels, choice, region, providers: pixelProviders, cmpProvider, googleTags });
const names = (xs) => xs.map((p) => p.provider).sort();

test("consent preview: builtin banner in the EU", () => {
  const und = preview({ mode: "banner" }, "undecided", "eu");
  assert.equal(und.banner, "builtin");
  assert.deepEqual(names(und.load), ["GA4"]); // Consent Mode
  assert.deepEqual(names(und.blocked), ["META", "PLAUSIBLE"]);
  assert.deepEqual(names(preview({ mode: "banner" }, "accepted", "eu").load), ["GA4", "META", "PLAUSIBLE"]);
  assert.deepEqual(names(preview({ mode: "banner", googleConsentMode: false }, "rejected", "eu").load), []);
});

test("consent preview: regions, opt-out, per-pixel category, consent tools", () => {
  // eu-uk only (default): everyone else gets everything, no banner.
  const other = preview({ mode: "banner" }, "undecided", "other");
  assert.equal(other.banner, null);
  assert.equal(other.mode, "none");
  assert.deepEqual(names(other.load), ["GA4", "META", "PLAUSIBLE"]);
  // US opt-out: loads until refused.
  assert.deepEqual(names(preview({ mode: "banner", usMode: "opt-out" }, "undecided", "us").load), ["GA4", "META", "PLAUSIBLE"]);
  assert.deepEqual(names(preview({ mode: "banner", usMode: "opt-out" }, "rejected", "us").load), ["GA4"]);
  // category override moves META under analytics.
  const r = preview({ mode: "banner", granular: true }, "rejected", "eu", [{ provider: "META", pixelId: "1", extra: { category: "analytics" } }]);
  assert.equal(r.blocked[0].category, "analytics");
  // A consent tool without its connector never answers.
  const t = preview({ provider: "cookiebot" }, "accepted", "eu");
  assert.equal(t.banner, null);
  assert.ok(t.notes.some((n) => n.includes("COOKIEBOT is not connected")));
  assert.deepEqual(names(t.load), ["GA4"]);
  const ok = preview({ provider: "cookiebot" }, "accepted", "eu", [{ provider: "COOKIEBOT", pixelId: "x" }, { provider: "META", pixelId: "1" }]);
  assert.equal(ok.banner, "cookiebot (its own banner)");
  assert.deepEqual(names(ok.load), ["META"]);
  // No consent settings: all load; no pixels: nothing.
  assert.deepEqual(names(preview(undefined, "undecided", "eu").load), ["GA4", "META", "PLAUSIBLE"]);
  assert.deepEqual(preview({ mode: "banner" }, "undecided", "eu", []).load, []);
  assert.throws(() => preview({}, "maybe", "eu"));
});

test("consent preview: a CMP's undecided state is its regional default; Lucida cookieless", () => {
  const crossly = { provider: "cookiemunch", euMode: "opt-in", usMode: "opt-out", respectGpc: true };
  const px = [{ provider: "COOKIEMUNCH", pixelId: "x" }, { provider: "LUCIDA", pixelId: "pk_1" }, { provider: "META", pixelId: "1" }];
  const us = preview(crossly, "undecided", "us", px);
  assert.deepEqual(names(us.load), ["LUCIDA", "META"]);
  assert.ok(us.notes.some((n) => n.includes("default") && n.includes("decides at runtime")));
  const eu = preview(crossly, "undecided", "eu", px);
  assert.deepEqual(names(eu.load), []);
  assert.deepEqual(names(eu.blocked), ["LUCIDA", "META"]);
  const cl = preview({ ...crossly, lucidaMode: "cookieless" }, "undecided", "eu", px);
  assert.deepEqual(cl.load.map((p) => [p.provider, p.why]), [["LUCIDA", "cookieless until analytics is granted"]]);
  assert.deepEqual(names(preview(crossly, "rejected", "us", px).load), []);
});
