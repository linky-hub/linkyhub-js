import { LinkyHubConnectionError, LinkyHubError } from "./errors.js";
import { operations, type OperationId, type Resources } from "./operations.js";
import type { Data, Item, ListOperationId, Params } from "./types.js";

export interface LinkyHubOptions {
  /** A personal API key (`ak_…`) or an OAuth access token from Atlas. Defaults to `process.env.LINKYHUB_API_KEY`. */
  token?: string;
  /** Defaults to `https://linkyhub.net/api/v3`. */
  baseUrl?: string;
  /** Retries for 429, 5xx and network errors. Default 2. */
  maxRetries?: number;
  /** Per-attempt timeout in ms. Default 30000. */
  timeout?: number;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
}

export interface RateLimit {
  limit: number | null;
  remaining: number | null;
  /** Seconds until the window resets. */
  reset: number | null;
}

const VERSION = "0.1.0";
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
  }

  /** Call any operation by its OpenAPI `operationId`. */
  async request<K extends OperationId>(id: K, params: Params<K> = {} as Params<K>): Promise<Data<K>> {
    const [method, template] = operations[id];
    const p = params as { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal };
    const path = template.replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = p.path?.[k];
      if (v == null) throw new TypeError(`${id}: missing path parameter "${k}"`);
      return encodeURIComponent(String(v));
    });
    const url = new URL(this.baseUrl + path);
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
    if (p.body instanceof FormData) body = p.body;
    else if (p.body !== undefined) {
      body = JSON.stringify(p.body);
      headers["content-type"] = "application/json";
    }
    // Every write carries an Idempotency-Key (yours, or a fresh one), so retrying it can never act twice:
    // the server replays the first response.
    if (method !== "GET" && !Object.keys(headers).some((h) => h.toLowerCase() === "idempotency-key")) {
      headers["idempotency-key"] = crypto.randomUUID();
    }
    const replayable = true;
    const maxRetries = this.opts.maxRetries ?? 2;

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
        if (replayable && attempt < maxRetries) {
          await sleep(backoff(attempt));
          continue;
        }
        throw new LinkyHubConnectionError(`${method} ${path}: ${(err as Error).message}`, { cause: err });
      }
      this.rateLimit = {
        limit: num(res.headers.get("ratelimit-limit")),
        remaining: num(res.headers.get("ratelimit-remaining")),
        reset: num(res.headers.get("ratelimit-reset")),
      };
      if (res.ok) {
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as Data<K>;
      }
      const retry = res.status === 429 || (res.status >= 500 && replayable);
      if (retry && attempt < maxRetries) {
        await res.body?.cancel();
        const after = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : backoff(attempt));
        continue;
      }
      const text = await res.text();
      let json: any = text;
      try {
        json = JSON.parse(text);
      } catch {}
      throw new LinkyHubError(res.status, json?.error ?? "unknown_error", json?.message ?? (text || res.statusText), res.headers, json);
    }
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

const backoff = (attempt: number) => Math.min(500 * 2 ** attempt, 8000) * (0.75 + Math.random() * 0.5);

export interface LinkyHub extends Resources {}
