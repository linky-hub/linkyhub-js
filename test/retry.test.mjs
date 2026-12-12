import { test } from "node:test";
import assert from "node:assert/strict";
import { LinkyHub, canRetry, retryDelay } from "../dist/index.js";

test("canRetry: idempotent verbs and keyed POSTs only", () => {
  for (const m of ["GET", "PUT", "DELETE", "head"]) assert.equal(canRetry(m), true, m);
  assert.equal(canRetry("POST"), false);
  assert.equal(canRetry("PATCH", {}), false);
  assert.equal(canRetry("POST", { "Idempotency-Key": "k" }), true);
});

test("retryDelay honours Retry-After seconds and dates, else backs off", () => {
  assert.equal(retryDelay("2", 0), 2000);
  assert.equal(retryDelay(new Date(10_000).toUTCString(), 0, 7_000), 3000);
  const d = retryDelay(null, 1);
  assert.ok(d >= 4500 && d <= 7500, String(d));
  assert.equal(retryDelay("9999", 0), 60_000);
});

function mock(...replies) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const r = replies.shift() ?? { status: 200, body: {} };
    if (r.throw) throw new Error("reset");
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: r.headers });
  };
  return { fetch, calls };
}

test("POST is retried on 503 with the same auto Idempotency-Key", async () => {
  const m = mock({ status: 503, headers: { "retry-after": "0" } }, { body: { ok: 1 } });
  const lh = new LinkyHub({ token: "t", fetch: m.fetch });
  assert.deepEqual(await lh.raw("POST", "/x", { body: {} }), { ok: 1 });
  const keys = m.calls.map((c) => c.init.headers["idempotency-key"]);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test("429 on GET waits for Retry-After then succeeds; gives up after maxRetries", async () => {
  const m = mock({ status: 429, headers: { "retry-after": "0" } }, { status: 429, headers: { "retry-after": "0" } });
  const lh = new LinkyHub({ token: "t", fetch: m.fetch, maxRetries: 1 });
  await assert.rejects(lh.raw("GET", "/x"), { name: "LinkyHubError", status: 429 });
  assert.equal(m.calls.length, 2);
});

test("uploadMedia sends multipart with the file", async () => {
  const m = mock({ body: { url: "https://cdn/x.png" } });
  const lh = new LinkyHub({ token: "t", fetch: m.fetch });
  const out = await lh.uploadMedia(Buffer.from("png"));
  assert.equal(out.url, "https://cdn/x.png");
  assert.ok(m.calls[0].url.endsWith("/media"));
  assert.ok(m.calls[0].init.body instanceof FormData);
});

test("uploadFont and uploadVideo post multipart to their endpoints, retried with one key", async () => {
  const m = mock({ status: 503, headers: { "retry-after": "0" } }, { body: { url: "f", format: "woff2" } }, { body: { url: "v", mime: "video/mp4", bytes: 3 } });
  const lh = new LinkyHub({ token: "t", fetch: m.fetch });
  assert.equal((await lh.uploadFont(new Blob(["x"]))).format, "woff2");
  assert.equal((await lh.uploadVideo(Buffer.from("mp4"))).mime, "video/mp4");
  assert.deepEqual(m.calls.map((c) => new URL(c.url).pathname), ["/api/v3/media/fonts", "/api/v3/media/fonts", "/api/v3/media/videos"]);
  assert.equal(m.calls[0].init.headers["idempotency-key"], m.calls[1].init.headers["idempotency-key"]);
});

test("uploadVideo sends trim options as form fields; pages.render returns bytes", async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: new URL(String(url)), init });
    return calls.length === 1 ? Response.json({ url: "v", posterUrl: "p" }) : new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });
  };
  const lh = new LinkyHub({ token: "t", fetch });
  assert.equal((await lh.uploadVideo(Buffer.from("mp4"), { start: 2, duration: 5, mute: true })).posterUrl, "p");
  const f = calls[0].init.body;
  assert.deepEqual([f.get("start"), f.get("duration"), f.get("mute"), f.get("width")], ["2", "5", "true", null]);
  const img = await lh.pages.render("pg 1", { draft: true, width: 390, height: "full", scheme: "dark", freeze: false });
  assert.ok(img instanceof Uint8Array);
  assert.deepEqual([...img], [137, 80, 78, 71]);
  assert.equal(calls[1].url.pathname, "/api/v3/pages/pg%201/render");
  assert.equal(calls[1].url.search, "?draft=true&width=390&height=full&scheme=dark&freeze=false");
  assert.equal(typeof lh.pages.list, "function");
});

test("429 within maxRetryWait is retried with the same key; a longer Retry-After throws with retryAfter", async () => {
  const m = mock({ status: 429, headers: { "retry-after": "0" } }, { body: { url: "v" } });
  const lh = new LinkyHub({ token: "t", fetch: m.fetch });
  assert.equal((await lh.uploadVideo(Buffer.from("mp4"), { idempotencyKey: "fixed" })).url, "v");
  assert.deepEqual(m.calls.map((c) => c.init.headers["idempotency-key"]), ["fixed", "fixed"]);

  const long = mock({ status: 429, headers: { "retry-after": "1520" }, body: { error: "rate_limited", limit: { max: 10, windowSeconds: 3600, scope: "video uploads" }, retryAfter: 1520 } });
  const lh2 = new LinkyHub({ token: "t", fetch: long.fetch });
  await assert.rejects(lh2.uploadVideo(Buffer.from("mp4")), (e) => e.status === 429 && e.retryAfter === 1520 && e.body.limit.max === 10);
  assert.equal(long.calls.length, 1);
});

test("a large video goes as the raw body with options in the query", async () => {
  const m = mock({ body: { url: "v" } });
  const lh = new LinkyHub({ token: "t", fetch: m.fetch });
  const big = new File([new Uint8Array(9 * 1024 * 1024)], "a.mp4", { type: "video/mp4" });
  await lh.uploadVideo(big, { start: 1, mute: true });
  const { url, init } = m.calls[0];
  assert.ok(init.body instanceof Blob && !(init.body instanceof FormData));
  assert.equal(init.headers["content-type"], "video/mp4");
  assert.equal(new URL(url).search, "?start=1&mute=true");
});

const html = '<!DOCTYPE html><html><head><title>linkyhub.net | 502: Bad gateway</title></head><body>' + "x".repeat(5000) + " cloudflare</body></html>";
function htmlFetch(n, then = { ok: 1 }) {
  const calls = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      if (calls.length <= n) return new Response(html, { status: 502, headers: { "content-type": "text/html", server: "cloudflare", "cf-ray": "1" } });
      return Response.json(then);
    },
  };
}

test("HTML 502: one-line message, code bad_gateway, body kept separately and truncated", async () => {
  const m = htmlFetch(9);
  const lh = new LinkyHub({ token: "t", fetch: m.fetch, maxRetries: 0 });
  const e = await lh.raw("GET", "/me").catch((x) => x);
  assert.equal(e.message, "502 Bad Gateway from https://linkyhub.net/api/v3/me (Cloudflare; the API is down or deploying)");
  assert.equal(e.code, "bad_gateway");
  assert.equal(e.retryable, true);
  assert.ok(typeof e.body === "string" && e.body.startsWith("<!DOCTYPE") && e.body.length <= 2001);
});

test("502 is retried with the same Idempotency-Key, then succeeds; onRetry reports it", async () => {
  const m = htmlFetch(2);
  const seen = [];
  const lh = new LinkyHub({ token: "t", fetch: m.fetch, onRetry: (i) => seen.push([i.attempt, i.status]) });
  const orig = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => orig(fn, 0); // skip the real backoff
  try {
    assert.deepEqual(await lh.raw("POST", "/links", { body: {}, headers: { "Idempotency-Key": "k" } }), { ok: 1 });
  } finally {
    globalThis.setTimeout = orig;
  }
  assert.deepEqual(m.calls.map((c) => c.init.headers["Idempotency-Key"]), ["k", "k", "k"]);
  assert.deepEqual(seen, [[1, 502], [2, 502]]);
});

test("a POST without an Idempotency-Key is not retried", async () => {
  const m = htmlFetch(1);
  const lh = new LinkyHub({ token: "t", fetch: m.fetch });
  // The SDK keys every write itself; an empty key opts out, and then the POST is sent once.
  await assert.rejects(lh.raw("POST", "/x", { body: {}, headers: { "idempotency-key": "" } }), { status: 502 });
  assert.equal(m.calls.length, 1);
  assert.equal("idempotency-key" in m.calls[0].init.headers, false);
});

test("the retry budget is respected: no retry that would end past it", async () => {
  const m = htmlFetch(99);
  const lh = new LinkyHub({ token: "t", fetch: m.fetch, retryBudget: 10_000, maxRetries: 10 });
  const orig = globalThis.setTimeout;
  const now = Date.now;
  let clock = now();
  Date.now = () => clock;
  globalThis.setTimeout = (fn, ms) => { clock += ms; return orig(fn, 0); }; // fake clock: sleeping advances time
  try {
    await assert.rejects(lh.raw("GET", "/x"), { status: 502 });
  } finally {
    globalThis.setTimeout = orig;
    Date.now = now;
  }
  // backoff 2s, 6s (±25%): the third wait (~18s) would pass 10s, so 2 or 3 calls, never more.
  assert.ok(m.calls.length >= 2 && m.calls.length <= 3, String(m.calls.length));
  assert.ok(clock - now() < 10_000 + 1000);
});

test("status(): up with latency and apiVersion; 503 and unreachable are down; falls back to /api/health on 404", async () => {
  const ok = new LinkyHub({ token: "t", fetch: async (u) => (assert.equal(String(u), "https://linkyhub.net/api/v3/health"), Response.json({ status: "ok", apiVersion: "3.0.0" })) });
  const s = await ok.status();
  assert.deepEqual([s.up, s.status, s.apiVersion], [true, 200, "3.0.0"]);
  assert.equal(typeof s.latencyMs, "number");
  const urls = [];
  const old = new LinkyHub({ token: "t", fetch: async (u) => (urls.push(String(u)), urls.length === 1 ? new Response("nope", { status: 404 }) : Response.json({ status: "down" }, { status: 503 })) });
  assert.deepEqual([(await old.status()).up, urls[1]], [false, "https://linkyhub.net/api/health"]);
  const dead = new LinkyHub({ token: "t", fetch: async () => { throw new TypeError("fetch failed"); } });
  assert.deepEqual(await dead.status().then((x) => [x.up, x.status, x.body.error]), [false, 0, "fetch failed"]);
});
