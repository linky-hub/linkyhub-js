# @linkyhub/sdk

The official TypeScript client for the [Linky Hub](https://linkyhub.net) API v3.

- Every one of the API's operations, typed from the [OpenAPI spec](https://github.com/linky-hub/linkyhub-openapi) (params, bodies and responses).
- Resource namespaces named after each `operationId`: `lh.products.list()`, `lh.orders.get()`, `lh.products.files.add()`.
- Bearer auth with a personal API key (`ak_…`) or an OAuth access token from Atlas.
- Retries `429`, `502`, `503`, `504` and network errors (`ECONNRESET`, `fetch failed`) with exponential backoff and jitter (about 2s, 6s, 18s, 54s), honouring `Retry-After`, within a 90s budget. Reads and every write carrying an `Idempotency-Key` are retried; every write gets one (yours, or a generated UUID; pass an empty `Idempotency-Key` to send none, and then it is never retried), so a retry never acts twice.
- A pagination helper, typed errors, and the `RateLimit-*` headers of the last call.
- Zero runtime dependencies. ESM. Node 20+, Bun, Deno, Workers.

To verify webhooks, use [`@linkyhub/webhooks`](https://github.com/linky-hub/linkyhub-webhooks-js).

## Install

```bash
npm install @linkyhub/sdk
```

> Not on npm yet? Install the release tarball:
> `npm install https://github.com/linky-hub/linkyhub-js/releases/download/v0.1.0/linkyhub-sdk-0.1.0.tgz`

## Use

```ts
import { LinkyHub } from "@linkyhub/sdk";

const lh = new LinkyHub({ token: process.env.LINKYHUB_API_KEY }); // or an OAuth access token

const me = await lh.profile.get();

const { data: products, nextCursor } = await lh.products.list({ query: { limit: 50 } });

const product = await lh.products.get({ path: { productId: products[0]!.id } });

const created = await lh.products.create({
  body: { name: "Sticker pack", priceCents: 500 },
  headers: { "Idempotency-Key": crypto.randomUUID() }, // a retry returns the first product
});
```

Every method takes one object: `path`, `query`, `body`, `headers` and `signal`, each typed for that operation. Methods mirror the `operationId`s in the [API reference](https://linkyhub.net/docs); `lh.request("products.list", {...})` calls any of them by id.

### Pagination

```ts
for await (const product of lh.paginate("products.list", { query: { updatedSince: "2026-01-01T00:00:00Z" } })) {
  console.log(product.id, product.name);
}
```

### Errors

```ts
import { LinkyHubError } from "@linkyhub/sdk";

try {
  await lh.products.get({ path: { productId: "nope" } });
} catch (err) {
  if (err instanceof LinkyHubError && err.code === "not_found") { /* … */ }
  else throw err;
}
```

`LinkyHubError` carries `status`, `code` (`unauthorized`, `invalid_token`, `insufficient_scope`, `invalid_request`, `not_found`, `conflict`, `rate_limited`, `server_error`), `message`, `headers`, `body` and `retryable` (429/502/503/504). A non-JSON error (a proxy's HTML 502 page) gets a one-line `message` such as `502 Bad Gateway from https://linkyhub.net/api/v3/me (Cloudflare; the API is down or deploying)`, a `code` from the status (`internal_error`, `bad_gateway`, `unavailable`, `gateway_timeout`) and the raw text in `body`, cut to 2000 characters. Network failures throw `LinkyHubConnectionError`.

### Status

`await lh.status()` calls the public `GET /api/v3/health` (no token, no retries) and never throws: `{ up, status, latencyMs, apiVersion, body }`, `up: false` on a 503 or no response.

### Rate limits

600 requests a minute per app and creator. After any call, `lh.rateLimit` holds `{ limit, remaining, reset }`.

### Options

| Option | Default | |
| --- | --- | --- |
| `token` | `process.env.LINKYHUB_API_KEY` | Personal API key or OAuth access token |
| `baseUrl` | `https://linkyhub.net/api/v3` | |
| `maxRetries` | `4` | For 429, 502, 503, 504 and network errors |
| `retryBudget` | `90000` | Total ms a call may spend retrying; a retry that would end later is not made |
| `maxRetryWait` | `60000` | Longest `Retry-After` waited for; a longer one throws |
| `onRetry` | | `({ attempt, delay, status, error, method, url }) => void`, before each wait |
| `timeout` | `30000` | Per attempt, ms |
| `fetch` | global `fetch` | |
| `headers` | | Sent with every request |

## Page as code

Keep your page in a file, review changes like a pull request, and apply them from CI.

```bash
npm i -g @linkyhub/cli
export LINKYHUB_API_KEY=ak_…
linkyhub pull > page.json             # today's page as a spec
linkyhub validate -f page.json        # offline: blocks, theme, profile, SEO, link settings; unknown fields only warn
linkyhub plan -f page.json            # coloured diff of what would change
linkyhub apply -f page.json --draft   # save as a draft, print a preview URL
linkyhub apply -f page.json --yes     # publish (add --prune to remove blocks not in the file)
```

Blocks are matched by their `key`. Local paths (`"avatar": "./avatar.png"`, images, videos and posters in block settings and backgrounds, fonts in `theme.typography`) are uploaded first and cached by content hash in `.linkyhub/cache.json`. See [`examples/page.json`](examples/page.json). `linkSettings.utmSource|utmMedium|utmCampaign|utmContent` accept `{blockKey}`, `{blockId}` and `{title}` placeholders.

In TypeScript the spec is typed per block, so `settings` is checked at compile time:

```ts
import { definePage, validateSpec } from "@linkyhub/sdk";

const page = definePage({
  blocks: [{ key: "shop", type: "LINK", settings: { title: "Shop", url: "https://example.com" } }],
});
validateSpec(page); // [] when valid, else ["blocks[0] (shop).settings.title: required", …]
const warnings = []; validateSpec(page, { warnings }); // unknown (newer) fields land in warnings, never errors
```

### Consent and pixels

Tracking pixels and the cookie consent banner work together, so keep both in the spec:

- **Consent** is a page setting at `theme.components.pageSettings.consent` (`mode: "banner"`, `regions`, `euMode`/`usMode`/`otherMode`, `provider: "builtin"` or your own consent tool such as `"cookiebot"`, `googleConsentMode`, `granular`, …). Putting `consent` anywhere else only warns, with a hint: `consent: unknown field …; did you mean theme.components.pageSettings.consent?`
- **Pixels** are a top-level `pixels` array: `[{ "provider": "META", "pixelId": "123…" }, { "provider": "COOKIEBOT", "pixelId": "<cbid>" }]`. `extra` holds the provider's other fields and `category` (`analytics` | `marketing`) to move a pixel to the other consent category. A consent tool you pick in `consent.provider` must also be connected here. Providers are listed in `pixelProviders` (generated from Linky Hub's own list).

```json
{
  "theme": { "components": { "pageSettings": { "consent": { "mode": "banner", "regions": "all", "usMode": "opt-out" } } } },
  "pixels": [{ "provider": "META", "pixelId": "1234567890" }, { "provider": "GA4", "pixelId": "G-ABC123" }],
  "blocks": []
}
```

```bash
linkyhub pixels list
linkyhub pixels set GA4 G-ABC123 --extra '{"category":"analytics"}'
linkyhub pixels remove META
linkyhub preview --consent undecided --region eu -f page.json   # banner shown? which scripts load or are blocked
```

`pull` writes the main page's pixels; `plan`/`apply` sync the array through `/pixels` (pixels missing from the file are removed only with `--prune`). Pixels belong to the account's main page, so a spec with `pixels` can't be used with `--page`. `preview --consent accepted|rejected|undecided [--region eu|us|other]` mirrors the page's gating: the region picks opt-in, opt-out or none; Google tags load at once in Consent Mode; everything else waits for its category.

### Uploads

```ts
const { url } = await lh.uploadMedia("./hero.jpg");   // path (Node), Buffer/Uint8Array, Blob or File
await lh.uploadAvatar(buffer);
const font = await lh.uploadFont("./Brand.woff2");     // woff2, woff, ttf, otf → { url, family?, format }
const video = await lh.uploadVideo("./intro.mp4");     // mp4, webm, mov up to 200 MB (Pro; large files stream as the raw body) → { url, mime, bytes }
```

These call `POST /media`, `POST /me/avatar`, `POST /media/fonts` and `POST /media/videos`, with the same retry rules as every other call.

### Calling newer endpoints

`lh.raw("POST", "/pages/p1/plan", { body })` calls any path with the same auth, retries and errors.

### Retries

Retried on 429, 5xx and network errors, waiting for `Retry-After` (seconds or a date) or backing off exponentially: only for `GET`/`PUT`/`DELETE` and writes carrying an `Idempotency-Key`. The SDK adds a key to every write (or uses yours), so a retried `POST` is replayed by the server rather than run twice.

## Regenerate from the spec

```bash
pnpm generate            # linky-hub/linkyhub-openapi, falling back to https://linkyhub.net/api/v3/openapi.json
pnpm generate ./openapi.json
```

This rewrites `openapi.json`, `src/schema.d.ts` (openapi-typescript) and `src/operations.ts`.

Block types: `LINKYHUB_API_KEY=ak_… pnpm generate:blocks` (live `GET /block-types`) or `pnpm generate:blocks block-types.json` rewrites `block-types.json` and `src/blocks.ts`. Pass a pixels dump as the third file (`generate:blocks bt.json page.json pixels.json`) to regenerate `src/pixels.ts` and the `pixels.set`/`pixels.delete` provider enum in `openapi.json` and `src/schema.d.ts`; rerun it after `pnpm generate`, whose published spec may list fewer providers.

## Develop

```bash
pnpm install && pnpm typecheck && pnpm build && pnpm test
```

Releases: publish a GitHub release tagged `vX.Y.Z` (matching `package.json`) and the Release workflow publishes to npm using the `NPM_TOKEN` secret.

## License

MIT

## Serve your page on your own site

Show your Linky Hub page at a path on your existing site (e.g. `yoursite.com/links`), with no DNS changes. Search engines treat it as part of your site.

```ts
// Cloudflare Worker (add a route for yoursite.com/links)
import { linkyhubWorker } from "@linkyhub/sdk/proxy";
export default linkyhubWorker({ username: "you" });
```

```ts
// Next.js: middleware.ts
import { linkyhubMiddleware } from "@linkyhub/sdk/proxy";
export const middleware = linkyhubMiddleware({ username: "you", path: "/links" });
```

Anything with the Fetch API (Bun, Deno, Hono, a route handler) can call `proxyPage(request, { username: "you" })`. Then set the page's address on your site, `PUT /site { siteUrl: "https://yoursite.com/links" }` or in the dashboard, so search engines credit your site.
