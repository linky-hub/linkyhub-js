import { describe, expect, it } from "vitest";
import { isColor, validateSpec } from "../src/index.js";

describe("colour fields", () => {
  it("accepts every format the API does", () => {
    for (const c of ["#4f46e5", "#4f46e580", "rgb(79 70 229 / 50%)", "rgba(79, 70, 229, 0.5)", "hsl(243 75% 59%)", "hwb(243 20% 10%)", "oklch(0.51 0.23 277)", "lab(40 30 -80)", "white", "transparent", "currentColor"]) {
      expect(isColor(c), c).toBe(true);
    }
  });

  it("rejects anything else, including CSS injection", () => {
    for (const c of ["red;}body{", "var(--x)", "url(x)", "expression(alert(1))", "#ff", "rgb(1 2)", "notacolour"]) {
      expect(isColor(c), c).toBe(false);
    }
  });

  it("validates colour settings offline", () => {
    const block = (badgeColor: string) => ({ blocks: [{ key: "a", type: "LINK", settings: { title: "Hi", url: "https://example.com", badgeColor } }] });
    expect(validateSpec(block("rgb(79 70 229 / 50%)"))).toEqual([]);
    expect(validateSpec(block("var(--x)")).join()).toMatch(/badgeColor: Use a colour like/);
  });
});
