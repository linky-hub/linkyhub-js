import { LinkyHubConnectionError, LinkyHubError } from "./errors.js";
import { operations, type OperationId, type Resources } from "./operations.js";
import type { Data, Item, ListOperationId, Params } from "./types.js";

export interface LinkyHubOptions {
  /** A personal API key (`ak_…`) or an OAuth access token from Atlas. Defaults to `process.env.LINKYHUB_API_KEY`. */
  token?: string;
  /** Defaults to `https://linkyhub.net/api/v3`. */
  baseUrl?: string;
  /** Retries for 429, 502, 503, 504 and network errors (reads, and writes carrying an Idempotency-Key). Default 4. */
  maxRetries?: number;
  /** Total time (ms) a call may spend retrying; a retry that would end past it is not made. Default 90000. */
  retryBudget?: number;
  /** Called before each retry wait, e.g. to print "retrying in 4s (502)". */
  onRetry?: (info: RetryInfo) => void;
  /** Longest `Retry-After` (ms) waited for automatically; a longer one throws the 429 (with `retryAfter`) so you can decide. Default 60000. */
  maxRetryWait?: number;
  /** Per-attempt timeout in ms. Default 30000. */
  timeout?: number;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
}

export interface RetryInfo {
  /** 1 for the first retry. */
  attempt: number;
  /** Wait before it, ms. */
  delay: number;
  /** The HTTP status that caused it; undefined for a network error. */
  status?: number;
  error?: Error;
  method: string;
  url: string;
}

export interface Status {
  up: boolean;
  /** HTTP status of the health check; 0 when it got no response. */
  status: number;
  latencyMs: number;
  /** e.g. "3.0.0"; null when the server did not say. */
  apiVersion: string | null;
  /** The health body (`status`, `checks`, …), or `{ error }` when unreachable. */
  body: any;
}

export interface RateLimit {
  limit: number | null;
  remaining: number | null;
  /** Seconds until the window resets. */
  reset: number | null;
}

const VERSION = "0.11.0";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (v: string | null) => (v == null || v === "" ? null : Number(v));

export class LinkyHub {
  readonly baseUrl: string;
  /** Rate-limit headers from the most recent response. */
  rateLimit: RateLimit = { limit: null, remaining: null, reset: null };
  private readonly token: string;
  private readonly opts: LinkyHubOptions;

  constructor(opts: LinkyHubOptions = {}) {
    const token = opts.token ?? (typeof process !== "undefined" ? process.env?.LINKYHUB_API_KEY : undefined);
    if (!token) throw new Error("LinkyHub: pass { token } or set LINKYHUB_API_KEY");
    this.token = token;
    this.opts = opts;
    this.baseUrl = (opts.baseUrl ?? "https://linkyhub.net/api/v3").replace(/\/$/, "");
    // Build `client.products.list(...)`, `client.products.files.add(...)` etc. from the operation map.
    for (const id of Object.keys(operations) as OperationId[]) {
      const parts = id.split(".");
      let node = this as unknown as Record<string, any>;
      for (const p of parts.slice(0, -1)) node = node[p] ??= {};
      node[parts.at(-1)!] = (params?: Params<typeof id>) => this.request(id, params as never);
    }
    (this as any).pages.render = (pageId: string, o: RenderOptions = {}) => {
      const { signal, ...query } = o;
      return this.raw("GET", `/pages/${encodeURIComponent(pageId)}/render`, { query, signal, binary: true, headers: { accept: "image/*" } });
    };
  }

  /** Call any operation by its OpenAPI `operationId`. */
  async request<K extends OperationId>(id: K, params: Params<K> = {} as Params<K>): Promise<Data<K>> {
    const [method, template] = operations[id];
    const p = params as RawParams & { path?: Record<string, string> };
    const path = template.replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = p.path?.[k];
      if (v == null) throw new TypeError(`${id}: missing path parameter "${k}"`);
      return encodeURIComponent(String(v));
    });
    return this.raw(method, path, p) as Promise<Data<K>>;
  }

  /** Call any path under the base URL, with the same auth, retries and errors (for endpoints newer than this SDK). */
  async raw<T = any>(method: string, path: string, p: RawParams = {}): Promise<T> {
    method = method.toUpperCase();
    const url = new URL(this.baseUrl + (path.startsWith("/") ? path : "/" + path));
    for (const [k, v] of Object.entries(p.query ?? {})) {
      if (v == null) continue;
      for (const x of Array.isArray(v) ? v : [v]) url.searchParams.append(k, x instanceof Date ? x.toISOString() : String(x));
    }
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      accept: "application/json",
      "user-agent": `linkyhub-node/${VERSION}`,
      ...this.opts.headers,
      ...p.headers,
    };
    let body: BodyInit | undefined;
    if (p.body instanceof FormData || p.body instanceof Blob) body = p.body;
    else if (p.body !== undefined) {
      body = JSON.stringify(p.body);
      headers["content-type"] = "application/json";
    }
    // Every write carries an Idempotency-Key (yours, or a fresh one), so retrying it can never act twice:
    // the server replays the first response.
    // An empty key opts out: sent without one, and then never retried.
    const keyName = Object.keys(headers).find((h) => h.toLowerCase() === "idempotency-key");
    if (keyName && !headers[keyName]) delete headers[keyName];
    else if (method !== "GET" && !keyName) headers["idempotency-key"] = crypto.randomUUID();
    const replayable = canRetry(method, headers);
    const maxRetries = this.opts.maxRetries ?? 4;
    const deadline = Date.now() + (this.opts.retryBudget ?? 90_000);
    const retry = async (attempt: number, delay: number, status?: number, error?: Error) => {
      if (!replayable || attempt >= maxRetries || Date.now() + delay > deadline) return false;
      this.opts.onRetry?.({ attempt: attempt + 1, delay, status, error, method, url: String(url) });
      await sleep(delay);
      return true;
    };

    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await (this.opts.fetch ?? fetch)(url, {
          method,
          headers,
          body,
          signal: p.signal ? AbortSignal.any([p.signal, AbortSignal.timeout(this.opts.timeout ?? 30_000)]) : AbortSignal.timeout(this.opts.timeout ?? 30_000),
        });
      } catch (err) {
        if (p.signal?.aborted) throw err;
        if (await retry(attempt, backoff(attempt), undefined, err as Error)) continue;
        throw new LinkyHubConnectionError(`${method} ${path}: ${(err as Error).message}`, { cause: err });
      }
      this.rateLimit = {
        limit: num(res.headers.get("ratelimit-limit")),
        remaining: num(res.headers.get("ratelimit-remaining")),
        reset: num(res.headers.get("ratelimit-reset")),
      };
      if (res.ok) {
        if (p.binary) return new Uint8Array(await res.arrayBuffer()) as T;
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as T;
      }
      // Same Idempotency-Key on the retry: the server never keeps an error, so the retry runs fresh.
      const wait = retryDelay(res.headers.get("retry-after"), attempt, Date.now(), Infinity);
      if (RETRY_STATUS.includes(res.status) && wait <= (this.opts.maxRetryWait ?? 60_000) && (await retry(attempt, wait, res.status))) {
        await res.body?.cancel();
        continue;
      }
      throw await toError(res, url);
    }
  }

  /**
   * Is the API up? `GET /health` (public, no token, no retries). Never throws: a 503 or no answer is `{ up: false }`.
   * Falls back to the app's `/api/health` when the API is older than `/api/v3/health`.
   */
  async status(opts: { signal?: AbortSignal } = {}): Promise<Status> {
    const started = Date.now();
    const get = (u: string) =>
      (this.opts.fetch ?? fetch)(u, { headers: { accept: "application/json" }, signal: opts.signal ?? AbortSignal.timeout(this.opts.timeout ?? 30_000) });
    try {
      let res = await get(this.baseUrl + "/health");
      if (res.status === 404) res = await get(new URL("/api/health", this.baseUrl).href);
      const text = await res.text();
      let body: any;
      try {
        body = JSON.parse(text);
      } catch {
        body = { error: httpLine(res, res.url || this.baseUrl) };
      }
      return { up: res.ok, status: res.status, latencyMs: Date.now() - started, apiVersion: body?.apiVersion ?? null, body };
    } catch (err) {
      return { up: false, status: 0, latencyMs: Date.now() - started, apiVersion: null, body: { error: (err as Error).message } };
    }
  }

  /** Upload an image (a Blob/File, Buffer/Uint8Array, or a file path in Node) and get back `{ url, … }` for block settings. */
  async uploadMedia(file: Uploadable, opts: UploadOptions = {}): Promise<{ url: string; [k: string]: unknown }> {
    return this.raw("POST", "/media", { body: await toForm(file), ...uploadParams(opts) });
  }

  /** Upload a font (woff2, woff, ttf, otf) for theme typography. */
  async uploadFont(file: Uploadable, opts: UploadOptions = {}): Promise<{ url: string; family?: string; format: string }> {
    return this.raw("POST", "/media/fonts", { body: await toForm(file), ...uploadParams(opts) });
  }

  /**
   * Upload a video (mp4, webm or mov, up to 200 MB; Pro) for block settings or backgrounds. Trim/resize options go with it.
   * A large file with a known video type is sent as the raw body (the server streams it to disk) instead of multipart.
   */
  async uploadVideo(file: Uploadable, opts: VideoOptions & UploadOptions = {}): Promise<{ url: string; mime: string; bytes: number; posterUrl?: string }> {
    const { signal, idempotencyKey, ...fields } = opts;
    const blob = await toBlob(file);
    if (blob.size > RAW_VIDEO_BYTES && /^video\/(mp4|webm|quicktime)$/.test(blob.type)) {
      return this.raw("POST", "/media/videos", { body: blob, query: fields, headers: { "content-type": blob.type }, ...uploadParams({ signal, idempotencyKey }) });
    }
    return this.raw("POST", "/media/videos", { body: await toForm(blob, fields), ...uploadParams({ signal, idempotencyKey }) });
  }

  /** Replace the profile avatar with an image (Blob/File, Buffer/Uint8Array, or a file path in Node). */
  async uploadAvatar(file: Uploadable, opts: UploadOptions = {}): Promise<Record<string, unknown>> {
    return this.raw("POST", "/me/avatar", { body: await toForm(file), ...uploadParams(opts) });
  }

  /**
   * Walk every page of a list operation, following `nextCursor`.
   *
   *     for await (const product of client.paginate("products.list")) …
   */
  async *paginate<K extends ListOperationId>(id: K, params?: Params<K>): AsyncGenerator<Item<K>> {
    let cursor: string | undefined = (params?.query as { cursor?: string } | undefined)?.cursor;
    do {
      const page = (await this.request(id, { ...params, query: { ...params?.query, cursor } } as unknown as Params<K>)) as {
        data: Item<K>[];
        nextCursor?: string | null;
      };
      yield* page.data;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }
}

// 2s, 6s, 18s, 54s (±25%): four retries span about 80s, inside the default 90s budget.
const backoff = (attempt: number) => Math.min(2000 * 3 ** attempt, 60_000) * (0.75 + Math.random() * 0.5);
const RETRY_STATUS = [429, 502, 503, 504];
const STATUS_CODE: Record<number, string> = { 500: "internal_error", 502: "bad_gateway", 503: "unavailable", 504: "gateway_timeout" };
const REASON: Record<number, string> = { 429: "Too Many Requests", 500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout" };
const MAX_BODY = 2000;

/** "502 Bad Gateway from <url> (Cloudflare; the API is down or deploying)": one line, never the page itself. */
function httpLine(res: Response, url: URL | string, text = ""): string {
  const cf = /cloudflare/i.test(res.headers.get("server") ?? "") || res.headers.has("cf-ray") || /cloudflare/i.test(text);
  const hint = [502, 503, 504].includes(res.status) ? "the API is down or deploying" : "";
  const why = [cf && "Cloudflare", hint].filter(Boolean).join("; ");
  return `${res.status} ${REASON[res.status] ?? res.statusText ?? ""}`.trim() + ` from ${url}` + (why ? ` (${why})` : "");
}

async function toError(res: Response, url: URL): Promise<LinkyHubError> {
  const text = await res.text();
  try {
    const json = JSON.parse(text);
    if (json && typeof json === "object") return new LinkyHubError(res.status, json.error ?? STATUS_CODE[res.status] ?? "unknown_error", json.message ?? httpLine(res, url), res.headers, json);
  } catch {}
  // Not JSON (a proxy's HTML error page): a one-line message, the raw body kept separately and truncated.
  const body = text.length > MAX_BODY ? text.slice(0, MAX_BODY) + "…" : text;
  return new LinkyHubError(res.status, STATUS_CODE[res.status] ?? "unknown_error", httpLine(res, url, text), res.headers, body || null);
}

export interface RawParams {
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Return the response body as bytes (images and other non-JSON responses). */
  binary?: boolean;
}

export interface VideoOptions {
  /** Seconds to skip from the start. */
  start?: number;
  /** Seconds to keep. */
  duration?: number;
  mute?: boolean;
  /** Output width in px. */
  width?: number;
}

export interface RenderOptions {
  draft?: boolean;
  width?: number;
  /** Pixels, or "full" for the whole page. */
  height?: number | "full";
  scheme?: "light" | "dark";
  format?: "png" | "webp";
  /** false: let animations run instead of freezing them. */
  freeze?: boolean;
  signal?: AbortSignal;
}

/** Safe to send twice: reads, idempotent verbs, and any write carrying an Idempotency-Key. */
export function canRetry(method: string, headers: Record<string, string> = {}): boolean {
  if (["GET", "HEAD", "PUT", "DELETE"].includes(method.toUpperCase())) return true;
  return Object.keys(headers).some((h) => h.toLowerCase() === "idempotency-key");
}

/** Wait for a retry: `Retry-After` (seconds or an HTTP date) when given, else exponential backoff with jitter. Capped at `max` ms. */
export function retryDelay(retryAfter: string | null, attempt: number, now = Date.now(), max = 60_000): number {
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, max);
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return Math.min(Math.max(at - now, 0), max);
  }
  return backoff(attempt);
}

export interface UploadOptions {
  signal?: AbortSignal;
  /** Reuse one key when you retry an upload yourself (say after a long 429), so it can never be stored twice. */
  idempotencyKey?: string;
}
const uploadParams = ({ signal, idempotencyKey }: UploadOptions) => ({ signal, ...(idempotencyKey ? { headers: { "idempotency-key": idempotencyKey } } : {}) });

/** Videos past this go as the raw body (streamed server-side) rather than multipart. */
const RAW_VIDEO_BYTES = 8 * 1024 * 1024;

export type Uploadable = Blob | ArrayBuffer | Uint8Array | string;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf" };

/** A path becomes a disk-backed File (not read into memory), so a 200 MB video can be sent, and re-sent on a retry. */
async function toBlob(file: Uploadable): Promise<Blob> {
  if (typeof file === "string") {
    const { openAsBlob } = await import("node:fs");
    const name = file.split(/[\\/]/).pop()!;
    const type = MIME[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
    return new File([await openAsBlob(file)], name, { type });
  }
  return file instanceof Blob ? file : new Blob([file as BlobPart]);
}

async function toForm(file: Uploadable, fields: Record<string, unknown> = {}): Promise<FormData> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v != null) form.append(k, String(v));
  const blob = await toBlob(file);
  form.append("file", blob, (blob as File).name ?? "upload");
  return form;
}

export interface LinkyHub extends Resources {
  pages: Resources["pages"] & {
    /** Screenshot a page (GET /pages/{id}/render) as image bytes. */
    render(pageId: string, opts?: RenderOptions): Promise<Uint8Array>;
  };
}
