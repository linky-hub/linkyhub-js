import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateSpec, blockTypes } from "../dist/index.js";

test("example page validates", () => {
  assert.deepEqual(validateSpec(JSON.parse(readFileSync(new URL("../examples/page.json", import.meta.url), "utf8"))), []);
});

test("reports missing required, bad enums, duplicate keys; unknown types and settings only warn", () => {
  const warnings = [];
  const errs = validateSpec({
    blocks: [
      { key: "a", type: "LINK", settings: { url: "https://x" } },
      { key: "a", type: "NOPE", settings: {} },
      { key: "c", type: "LINK", settings: { title: "x", buttonShape: "blob", urll: "y" } },
    ],
  }, { warnings });
  assert.ok(errs.some((e) => e.includes("blocks[0] (a).settings.title: required")), errs.join("\n"));
  assert.ok(errs.some((e) => e.includes('duplicate "a"')));
  assert.ok(warnings.some((e) => e.includes("unknown block type")));
  assert.ok(!errs.some((e) => e.includes("unknown")));
  assert.ok(errs.some((e) => e.includes("buttonShape: must be one of")));
  assert.ok(warnings.some((e) => e.includes("urll: unknown setting")));
  assert.deepEqual(validateSpec({}), ["blocks: must be an array"]);
});

test("blockTypes carries every type with a schema", () => {
  assert.ok(blockTypes.length > 10);
  assert.ok(blockTypes.every((t) => t.settingsSchema.type === "object"));
});

test("null clears an optional setting, but a required one must be set", () => {
  assert.deepEqual(validateSpec({ blocks: [{ key: "a", type: "LINK", settings: { title: "x", thumbnailUrl: null, textWrap: "wrap" } }] }), []);
  assert.ok(validateSpec({ blocks: [{ key: "a", type: "LINK", settings: { title: null } }] }).some((e) => e.includes("title")));
  assert.deepEqual(validateSpec({ blocks: [{ key: "s", type: "SOCIAL", settings: { wrap: "single-row" } }] }), []);
});

test("videoOptions beside a video is not an unknown setting", () => {
  assert.deepEqual(validateSpec({ blocks: [{ key: "r", type: "VIDEO_REELS", settings: { items: [{ videoUrl: "./a.mp4", videoOptions: { start: 1 } }] } }] }).filter((e) => e.includes("videoOptions")), []);
});

// A theme in a spec is the whole theme (the server requires these).
const base = { backgroundColor: "#fff", textColor: "#111", buttonColor: "#4f46e5", accentColor: "#4f46e5", secondaryColor: "#eee", fontFamily: "Inter", fontSource: "system", layout: "CENTERED", buttonStyle: "rounded", buttonRadius: 8, backgroundType: "SOLID" };

test("theme, profile, seo and linkSettings are checked offline against the server's ranges", () => {
  const errs = validateSpec({
    theme: { ...base, buttonRadius: 99, layout: "SIDEWAYS", textColor: "var(--x)", typography: { nameSize: 200 } },
    profile: { bio: "x".repeat(501) },
    linkSettings: { linkRouting: "sometimes" },
    blocks: [],
  });
  for (const want of ["theme.buttonRadius: at most 64", "theme.layout: must be one of", "theme.textColor: Use a colour", "theme.typography.nameSize: at most 72", "profile.bio: at most 500", "linkSettings.linkRouting: must be one of"])
    assert.ok(errs.some((e) => e.startsWith(want)), `${want}\n${errs.join("\n")}`);
  assert.deepEqual(validateSpec({ theme: { ...base, buttonRadius: 12, layout: "CARD", textColor: "#fff", backgroundImageUrl: null }, blocks: [] }), []);
});

test("unknown fields (newer than the SDK) warn, never fail", () => {
  const warnings = [];
  assert.deepEqual(validateSpec({ theme: { ...base, sparkle: true, typography: { kerning: 1 } }, future: 1, blocks: [] }, { warnings }), []);
  assert.deepEqual(warnings.map((w) => w.split(":")[0]).sort(), ["future", "theme.sparkle", "theme.typography.kerning"]);
});

test("live schemas replace the bundled ones", () => {
  const schemas = { blockTypes: [{ type: "NEW", settingsSchema: { type: "object", properties: { n: { type: "integer", maximum: 3 } } } }], theme: { type: "object", properties: { glow: { type: "number", maximum: 1 } }, additionalProperties: false } };
  assert.deepEqual(validateSpec({ theme: { glow: 0.5 }, blocks: [{ key: "a", type: "NEW", settings: { n: 2 } }] }, { schemas }), []);
  const errs = validateSpec({ theme: { glow: 2 }, blocks: [{ key: "a", type: "LINK", settings: {} }] }, { schemas });
  assert.ok(errs.some((e) => e.startsWith("theme.glow: at most 1")) && errs.some((e) => e.includes("unknown block type")), errs.join("\n"));
});

test("null top-level fields (from pull) are unset, not errors", () => {
  assert.deepEqual(validateSpec({ linkSettings: null, seo: null, site: null, blocks: [] }), []);
});

test("pixels section: providers from the generated list, ids required, no duplicates", async () => {
  const { pixelProviders } = await import("../dist/index.js");
  assert.ok(pixelProviders.some((p) => p.provider === "COOKIEMUNCH" && p.kind === "cmp"));
  assert.deepEqual(validateSpec({ pixels: [{ provider: "META", pixelId: "123" }, { provider: "GA4", pixelId: "G-1", extra: { category: "marketing" } }], blocks: [] }), []);
  const errs = validateSpec({ pixels: [{ provider: "NOPE", pixelId: "" }, { provider: "META", pixelId: "1" }, { provider: "META", pixelId: "2", extra: { category: "ads" } }], blocks: [] });
  assert.ok(errs.some((e) => e.startsWith("pixels[0].provider: must be one of")));
  assert.ok(errs.includes("pixels[0].pixelId: required"));
  assert.ok(errs.includes("pixels[2].provider: duplicate META"));
  assert.ok(errs.includes("pixels[2].extra.category: must be analytics or marketing"));
});

test("unknown settings suggest where the key exists", () => {
  const warnings = [];
  validateSpec({ consent: {}, blocks: [] }, { warnings });
  assert.ok(warnings.some((w) => w.includes("consent: unknown field") && w.includes("did you mean theme.components.pageSettings.consent?")), warnings.join("\n"));
  const w2 = [];
  validateSpec({ blocks: [{ key: "a", type: "LINK", settings: { title: "x", url: "https://x", nopeNope: 1 } }] }, { warnings: w2 });
  assert.ok(w2.some((w) => w.includes("nopeNope: unknown setting") && !w.includes("did you mean")));
});
