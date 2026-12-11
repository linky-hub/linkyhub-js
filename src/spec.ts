import { blockTypes, type BlockSettingsMap, type BlockType } from "./blocks.js";
import { COLOR_HELP, isColor } from "./color.js";

export type { BlockSettingsMap, BlockType } from "./blocks.js";
export { blockTypes } from "./blocks.js";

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

/** Validate a value against the JSON Schema subset the block schemas use. Returns `path: message` strings. */
export function checkSchema(s: Schema, v: unknown, path = ""): string[] {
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
  if (Array.isArray(v) && s.items) v.forEach((x, i) => errs.push(...checkSchema(s.items!, x, `${path}[${i}]`)));
  if (actual === "object" && t === "object") {
    const o = v as Record<string, unknown>;
    for (const k of s.required ?? []) if (o[k] === undefined) errs.push(`${path ? path + "." : ""}${k}: required`);
    for (const [k, x] of Object.entries(o)) {
      // `videoOptions` beside a video is a per-file upload setting the CLI reads and strips before sending.
      if (k === "videoOptions" && !s.properties?.[k]) continue;
      const p = path ? `${path}.${k}` : k;
      const sub = s.properties?.[k] ?? (typeof s.additionalProperties === "object" ? s.additionalProperties : undefined);
      if (sub) errs.push(...checkSchema(sub, x, p));
      else if (s.properties && s.additionalProperties === false) errs.push(`${p}: unknown setting`);
    }
  }
  return errs;
}

const byType = new Map<string, Schema>(blockTypes.map((t) => [t.type, t.settingsSchema as Schema]));

/** Check a page spec offline against the block schemas. Empty array = valid. */
export function validateSpec(spec: unknown): string[] {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return ["(root): must be an object"];
  const blocks = (spec as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return ["blocks: must be an array"];
  const errs: string[] = [];
  const keys = new Set<string>();
  blocks.forEach((b: any, i) => {
    const at = `blocks[${i}]${b?.key ? ` (${b.key})` : ""}`;
    if (!b || typeof b !== "object") return void errs.push(`${at}: must be an object`);
    if (typeof b.key !== "string" || !b.key) errs.push(`${at}.key: required`);
    else if (keys.has(b.key)) errs.push(`${at}.key: duplicate "${b.key}"`);
    else keys.add(b.key);
    const schema = byType.get(b.type);
    if (!schema) return void errs.push(`${at}.type: unknown block type ${JSON.stringify(b.type)}`);
    // null on an optional setting clears it on apply (back to the default).
    const required = new Set(schema.required ?? []);
    const settings = b.settings && typeof b.settings === "object" ? Object.fromEntries(Object.entries(b.settings).filter(([k, v]) => v !== null || required.has(k))) : (b.settings ?? {});
    errs.push(...checkSchema(schema, settings, "settings").map((e) => `${at}.${e}`));
  });
  return errs;
}
