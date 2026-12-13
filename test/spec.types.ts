// Compile-time checks for the block union (run by `pnpm typecheck`).
import { definePage, type Block } from "../src/index.js";

definePage({ blocks: [{ key: "shop", type: "LINK", settings: { title: "Shop", url: "https://example.com" } }] });

// @ts-expect-error LINK needs a title
const noTitle: Block = { key: "a", type: "LINK", settings: { url: "https://example.com" } };
// @ts-expect-error unknown setting on LINK
const typo: Block = { key: "b", type: "LINK", settings: { title: "x", urll: "https://example.com" } };
// @ts-expect-error unknown block type
const badType: Block = { key: "c", type: "NOPE", settings: {} };
// @ts-expect-error enum value checked
const badEnum: Block = { key: "d", type: "LINK", settings: { title: "x", buttonShape: "blob" } };
export { noTitle, typo, badType, badEnum };

// pixels.set takes every provider in apps/web/src/lib/pixels.ts, not the old six.
import type { Params } from "../src/types.js";
export const cmp: Params<"pixels.set"> = { path: { provider: "COOKIEMUNCH" }, body: { pixelId: "site-id", extra: { category: "analytics" } } };
