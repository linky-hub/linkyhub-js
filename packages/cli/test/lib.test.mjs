import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uploadMethod, renderPlan, renderWarnings, appliedLine, videoFlags, openCache, uploadLocalFiles, sha256, checkProxy } from "../lib.js";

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
