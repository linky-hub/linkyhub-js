import { blockTypes, type BlockSettingsMap, type BlockType } from "./blocks.js";
import { COLOR_HELP, isColor } from "./color.js";
import { pageSchemas } from "./page-schemas.js";

export type { BlockSettingsMap, BlockType } from "./blocks.js";
export { blockTypes } from "./blocks.js";
export { pageSchemas } from "./page-schemas.js";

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
  blocks: Block[];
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

const TOP = new Set(["username", "profile", "theme", "seo", "hideBranding", "site", "linkSettings", "blocks"]);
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
    else if (k !== "blocks" && page[k] && v !== undefined) errs.push(...checkSchema(page[k], k === "theme" ? dropNulls(v, page[k]) : v, k, warnings));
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
    warnings.push(...w.map((e) => `${at}.${e}`));
  });
  return errs;
}
