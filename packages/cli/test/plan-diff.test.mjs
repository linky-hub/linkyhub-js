import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPlan } from "../lib.js";

const plain = new Proxy({}, { get: () => (s) => s });

test("key order inside objects is not a change, and empty sections print nothing", () => {
  const out = renderPlan({ changes: [
    { kind: "theme", before: { backgroundConfig: { layers: [{ type: "a", config: { x: 1 }, opacity: 1 }] } }, after: { backgroundConfig: { layers: [{ type: "a", opacity: 1, config: { x: 1 } }] } } },
    { kind: "profile", before: { socials: { x: "1", y: "2" } }, after: { socials: { y: "2", x: "1" } } },
  ] }, plain);
  assert.equal(out, "No changes. The page matches the spec.");
});

test("a real change still shows", () => {
  const out = renderPlan({ changes: [{ kind: "theme", before: { accent: "#000" }, after: { accent: "#fff" } }] }, plain);
  assert.match(out, /~ accent: "#000" → "#fff"/);
  assert.match(out, /1 to change/);
});
