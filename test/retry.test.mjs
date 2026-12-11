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
  assert.ok(d >= 750 && d <= 1250, String(d));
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
