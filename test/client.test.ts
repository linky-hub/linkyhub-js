import { describe, expect, it, vi } from "vitest";
import { LinkyHub, LinkyHubError } from "../src/index.js";

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
function mockFetch(...replies: Reply[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: URL | string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const r = replies.shift() ?? { body: {} };
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}
const client = (f: typeof fetch, maxRetries = 2) => new LinkyHub({ token: "ak_test", fetch: f, maxRetries });

describe("LinkyHub", () => {
  it("sends bearer auth, path params, query and parses JSON + rate limit", async () => {
    const m = mockFetch({ body: { id: "p1", name: "Tee" }, headers: { "RateLimit-Limit": "600", "RateLimit-Remaining": "599", "RateLimit-Reset": "60" } });
    const lh = client(m.fn);
    const p = await lh.products.get({ path: { productId: "p 1" } });
    expect(p.name).toBe("Tee");
    expect(m.calls[0]!.url).toBe("https://linkyhub.net/api/v3/products/p%201");
    expect((m.calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer ak_test");
    expect(lh.rateLimit).toEqual({ limit: 600, remaining: 599, reset: 60 });
  });

  it("sends JSON bodies and nested namespaces resolve", async () => {
    const m = mockFetch({ status: 201, body: { id: "x" } });
    await client(m.fn).products.create({ body: { name: "Tee", priceCents: 1000 } as never, headers: { "Idempotency-Key": "k1" } });
    expect(m.calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(m.calls[0]!.init.body as string)).toMatchObject({ name: "Tee" });
    expect(typeof client(m.fn).products.files.add).toBe("function");
  });

  it("retries 429 honouring Retry-After, then succeeds", async () => {
    const m = mockFetch({ status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "0.01" } }, { body: { data: [], nextCursor: null } });
    await client(m.fn).products.list();
    expect(m.calls).toHaveLength(2);
  });

  it("gives every write an Idempotency-Key and retries it with the same key", async () => {
    const m = mockFetch({ status: 502, body: { error: "server_error", message: "boom" }, headers: { "Retry-After": "0" } }, { body: { id: "p1" } });
    await expect(client(m.fn).products.create({ body: {} as never })).resolves.toMatchObject({ id: "p1" });
    expect(m.calls).toHaveLength(2);
    const keys = m.calls.map((c) => new Headers(c.init.headers as HeadersInit).get("idempotency-key"));
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("keeps a caller's own Idempotency-Key", async () => {
    const m = mockFetch({ body: {} });
    await client(m.fn).products.create({ body: {} as never, headers: { "Idempotency-Key": "mine" } });
    expect(new Headers(m.calls[0]!.init.headers as HeadersInit).get("idempotency-key")).toBe("mine");
  });

  it("throws a typed error after retries run out", async () => {
    const m = mockFetch(
      { status: 503, body: { error: "server_error" }, headers: { "Retry-After": "0" } },
      { status: 404, body: { error: "not_found", message: "No such product" } },
    );
    const err = await client(m.fn, 1).products.get({ path: { productId: "nope" } }).catch((e) => e);
    expect(err).toBeInstanceOf(LinkyHubError);
    expect(err).toMatchObject({ status: 404, code: "not_found", message: "No such product" });
  });

  it("paginates over nextCursor", async () => {
    const m = mockFetch({ body: { data: [{ id: "a" }, { id: "b" }], nextCursor: "c2" } }, { body: { data: [{ id: "c" }], nextCursor: null } });
    const ids: string[] = [];
    for await (const p of client(m.fn).paginate("products.list", { query: { limit: 2 } })) ids.push(p.id);
    expect(ids).toEqual(["a", "b", "c"]);
    expect(m.calls[1]!.url).toContain("cursor=c2");
    expect(m.calls[1]!.url).toContain("limit=2");
  });

  it("requires a token", () => {
    const old = process.env.LINKYHUB_API_KEY;
    delete process.env.LINKYHUB_API_KEY;
    expect(() => new LinkyHub()).toThrow(/LINKYHUB_API_KEY/);
    process.env.LINKYHUB_API_KEY = old;
  });
});
