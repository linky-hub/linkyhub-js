import { blockTypes, type BlockSettingsMap, type BlockType } from "./blocks.js";
import { COLOR_HELP, isColor } from "./color.js";
import { pageSchemas } from "./page-schemas.js";
import { pixelProviders, type PixelProvider } from "./pixels.js";

export type { BlockSettingsMap, BlockType } from "./blocks.js";
export { blockTypes } from "./blocks.js";
export { pageSchemas } from "./page-schemas.js";
export { pixelProviders, cmpProvider, googleTags, type PixelProvider } from "./pixels.js";

/** One block in a page spec. `type` picks the shape of `settings`. */
export type Block = {
  [T in BlockType]: {
    /** Stable key you choose; plan/apply match blocks by it. */
    key: string;
    type: T;
    settings: BlockSettingsMap[T];
    /** null on a field clears it. */
    style?: Record<string, unknown>;
    visible?: boolean;
    responsive?: Record<string, unknown>;
    translations?: Record<string, unknown>;
  };
}[BlockType];

/** A whole page as code: what `GET /pages/{id}/export` returns and `plan`/`apply` take. */
export interface PageSpec {
  username?: string;
  profile?: { displayName?: string; bio?: string; avatar?: string | null; socials?: unknown };
  theme?: Record<string, unknown>;
  seo?: Record<string, unknown>;
  hideBranding?: boolean;
  site?: Record<string, unknown>;
  linkSettings?: LinkSettings;
  /** The page's tracking pixels and consent tools (the CLI syncs these through /pixels; the server's spec ignores them). */
  pixels?: PixelSpec[];
  blocks: Block[];
}

/** One connected provider: its id and `extra` fields (see `pixels.list` fields), plus `category`: analytics | marketing. */
export interface PixelSpec {
  provider: PixelProvider;
  pixelId: string;
  extra?: Record<string, string>;
}

/** Page-wide link settings. UTM values may use the placeholders `{blockKey}`, `{blockId}` and `{title}`. */
export interface LinkSettings {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  [setting: string]: unknown;
}

/** Identity helper so an editor type-checks a spec written in TS. */
export const definePage = (spec: PageSpec): PageSpec => spec;

type Schema = {
  type?: string | readonly string[];
  enum?: readonly unknown[];
  const?: unknown;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  format?: string;
};

/**
 * Validate a value against the JSON Schema subset the block schemas use. Returns `path: message` strings.
 * Fields the schema doesn't know go to `warnings` (they may be newer than this SDK; the server decides).
 */
export function checkSchema(s: Schema, v: unknown, path = "", warnings: string[] = []): string[] {
  const at = path || "(root)";
  const types = [s.type ?? []].flat();
  if (v === null) return types.includes("null") ? [] : [`${at}: must not be null`];
  if (s.const !== undefined && v !== s.const) return [`${at}: must be ${JSON.stringify(s.const)}`];
  if (s.enum && !s.enum.includes(v)) return [`${at}: must be one of ${s.enum.map((e) => JSON.stringify(e)).join(", ")}`];
  const t = types.find((x) => x !== "null");
  const actual = Array.isArray(v) ? "array" : typeof v;
  if (t === "integer" ? !Number.isInteger(v) : t === "number" ? typeof v !== "number" : t && actual !== t) return [`${at}: must be ${t}`];
  const errs: string[] = [];
  if (typeof v === "string") {
    if (s.minLength != null && v.length < s.minLength) errs.push(`${at}: at least ${s.minLength} characters`);
    if (s.maxLength != null && v.length > s.maxLength) errs.push(`${at}: at most ${s.maxLength} characters`);
    if (s.format === "color" && !isColor(v)) errs.push(`${at}: ${COLOR_HELP}`);
  }
  if (typeof v === "number") {
    if (s.minimum != null && v < s.minimum) errs.push(`${at}: at least ${s.minimum}`);
    if (s.maximum != null && v > s.maximum) errs.push(`${at}: at most ${s.maximum}`);
  }
  if (Array.isArray(v) && s.items) v.forEach((x, i) => errs.push(...checkSchema(s.items!, x, `${path}[${i}]`, warnings)));
  if (actual === "object" && t === "object") {
    const o = v as Record<string, unknown>;
    for (const k of s.required ?? []) if (o[k] === undefined) errs.push(`${path ? path + "." : ""}${k}: required`);
    for (const [k, x] of Object.entries(o)) {
      // `videoOptions` beside a video is a per-file upload setting the CLI reads and strips before sending.
      if (k === "videoOptions" && !s.properties?.[k]) continue;
      const p = path ? `${path}.${k}` : k;
      const sub = s.properties?.[k] ?? (typeof s.additionalProperties === "object" ? s.additionalProperties : undefined);
      if (sub) errs.push(...checkSchema(sub, x, p, warnings));
      else if (s.properties && s.additionalProperties === false) warnings.push(`${p}: unknown setting (newer than this SDK? the server decides)`);
    }
  }
  return errs;
}

/** Schemas to validate against: bundled by default; pass the live API's to check against a newer server. */
export interface SpecSchemas {
  /** GET /block-types `types` (or any list with `type` and `settingsSchema`). */
  blockTypes?: readonly { type: string; settingsSchema: unknown }[];
  /** GET /theme-schema `themeSchema`. */
  theme?: unknown;
}
export interface ValidateOptions {
  schemas?: SpecSchemas;
  /** Collects warnings (unknown fields, unknown top-level keys); they never fail validation. */
  warnings?: string[];
}

const TOP = new Set(["username", "profile", "theme", "seo", "hideBranding", "site", "linkSettings", "pixels", "blocks"]);
// null on an optional top-level field clears it on apply (back to the default).
const dropNulls = (o: unknown, schema: Schema) =>
  o && typeof o === "object" && !Array.isArray(o)
    ? Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== null || [schema.properties?.[k]?.type ?? []].flat().includes("null") || (schema.required ?? []).includes(k)))
    : o;

/** Check a page spec offline against the block, theme, profile, SEO and link-settings schemas. Empty array = valid. */
export function validateSpec(spec: unknown, opts: ValidateOptions = {}): string[] {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return ["(root): must be an object"];
  const warnings = opts.warnings ?? [];
  const byType = new Map<string, Schema>((opts.schemas?.blockTypes ?? blockTypes).map((t) => [t.type, t.settingsSchema as Schema]));
  const page = { ...pageSchemas, ...(opts.schemas?.theme ? { theme: opts.schemas.theme } : {}) } as Record<string, Schema>;
  const errs: string[] = [];
  for (const [k, v] of Object.entries(spec)) {
    if (!TOP.has(k)) warnings.push(`${k}: unknown field (newer than this SDK? the server decides)`);
    else if (k === "pixels") errs.push(...checkPixels(v));
    // null on an optional top-level field (what pull may return) means unset.
    else if (k !== "blocks" && page[k] && v !== undefined && v !== null) errs.push(...checkSchema(page[k], k === "theme" ? dropNulls(v, page[k]) : v, k, warnings));
  }
  const blocks = (spec as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return [...errs, "blocks: must be an array"];
  const keys = new Set<string>();
  blocks.forEach((b: any, i) => {
    const at = `blocks[${i}]${b?.key ? ` (${b.key})` : ""}`;
    if (!b || typeof b !== "object") return void errs.push(`${at}: must be an object`);
    if (typeof b.key !== "string" || !b.key) errs.push(`${at}.key: required`);
    else if (keys.has(b.key)) errs.push(`${at}.key: duplicate "${b.key}"`);
    else keys.add(b.key);
    const schema = byType.get(b.type);
    // A type the bundled schemas don't know may be newer than this SDK: warn and let the server decide.
    if (!schema) return void (opts.schemas?.blockTypes ? errs : warnings).push(`${at}.type: unknown block type ${JSON.stringify(b.type)}`);
    // null on an optional setting clears it on apply (back to the default).
    const required = new Set(schema.required ?? []);
    const settings = b.settings && typeof b.settings === "object" ? Object.fromEntries(Object.entries(b.settings).filter(([k, v]) => v !== null || required.has(k))) : (b.settings ?? {});
    const w: string[] = [];
    errs.push(...checkSchema(schema, settings, "settings", w).map((e) => `${at}.${e}`));
    warnings.push(...w.map((e) => suggest(`${at}.${e}`, [[`${at}.settings`, schema]])));
  });
  warnings.splice(0, warnings.length, ...warnings.map((x) => (x.startsWith("blocks[") ? x : suggest(x, Object.entries(page)))));
  return errs;
}

const PIXEL_NAMES = new Set<string>(pixelProviders.map((p) => p.provider));
function checkPixels(v: unknown): string[] {
  if (v === null) return [];
  if (!Array.isArray(v)) return ["pixels: must be an array of { provider, pixelId, extra? }"];
  const errs: string[] = [], seen = new Set<string>();
  v.forEach((p: any, i) => {
    const at = `pixels[${i}]`;
    if (!p || typeof p !== "object") return void errs.push(`${at}: must be an object`);
    if (!PIXEL_NAMES.has(p.provider)) errs.push(`${at}.provider: must be one of ${[...PIXEL_NAMES].join(", ")}`);
    else if (seen.has(p.provider)) errs.push(`${at}.provider: duplicate ${p.provider}`);
    seen.add(p.provider);
    if (typeof p.pixelId !== "string" || !p.pixelId.trim()) errs.push(`${at}.pixelId: required`);
    if (p.extra != null && (typeof p.extra !== "object" || Array.isArray(p.extra) || Object.values(p.extra).some((x) => typeof x !== "string")))
      errs.push(`${at}.extra: must be an object of strings`);
    if (p.extra?.category != null && !["analytics", "marketing"].includes(p.extra.category)) errs.push(`${at}.extra.category: must be analytics or marketing`);
  });
  return errs;
}

/** Every path under `s` (prefixed) whose last key is `key`. */
function keyPaths(s: Schema | undefined, key: string, prefix: string, out: string[] = [], depth = 0): string[] {
  if (!s || typeof s !== "object" || depth > 12) return out;
  for (const [k, sub] of Object.entries(s.properties ?? {})) {
    const p = `${prefix}.${k}`;
    if (k === key) out.push(p);
    keyPaths(sub, key, p, out, depth + 1);
  }
  if (s.items) keyPaths(s.items, key, `${prefix}[]`, out, depth + 1);
  if (typeof s.additionalProperties === "object") keyPaths(s.additionalProperties, key, `${prefix}.*`, out, depth + 1);
  return out;
}

/** "theme.consent: unknown setting…" → "…; did you mean theme.components.pageSettings.consent?" when the key exists elsewhere. */
function suggest(warning: string, roots: [string, Schema][]): string {
  const m = /^(\S+): unknown (?:setting|field)/.exec(warning);
  if (!m) return warning;
  const at = m[1]!;
  const key = at.split(".").pop()!.replace(/\[\d+\].*$/, "");
  const found = [...new Set(roots.flatMap(([name, s]) => keyPaths(s, key, name)))].filter((p) => p !== at).sort((a, b) => a.length - b.length);
  return found.length ? `${warning}; did you mean ${found[0]}?` : warning;
}
