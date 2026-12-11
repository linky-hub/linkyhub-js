import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateSpec, blockTypes } from "../dist/index.js";

test("example page validates", () => {
  assert.deepEqual(validateSpec(JSON.parse(readFileSync(new URL("../examples/page.json", import.meta.url), "utf8"))), []);
});

test("reports unknown types, missing required, bad enums, unknown settings, duplicate keys", () => {
  const errs = validateSpec({
    blocks: [
      { key: "a", type: "LINK", settings: { url: "https://x" } },
      { key: "a", type: "NOPE", settings: {} },
      { key: "c", type: "LINK", settings: { title: "x", buttonShape: "blob", urll: "y" } },
    ],
  });
  assert.ok(errs.some((e) => e.includes("blocks[0] (a).settings.title: required")), errs.join("\n"));
  assert.ok(errs.some((e) => e.includes('duplicate "a"')));
  assert.ok(errs.some((e) => e.includes("unknown block type")));
  assert.ok(errs.some((e) => e.includes("buttonShape: must be one of")));
  assert.ok(errs.some((e) => e.includes("urll: unknown setting")));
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
