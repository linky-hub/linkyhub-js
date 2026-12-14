# Changelog: @linkyhub/sdk

## 0.19.0 (2026-12-14)

- **Changed:** `affiliates.list` now returns per-currency `balances` and a `currency`; `owedCents`/`paidCents` are for the currency with the most owed.
- Schemas regenerated: per-option currency prices (`priceOverrides[].variant`), form `fileLinks`/`fileLinkMinutes`, community `countsRefreshMinutes`, `import.refreshDrafts`, gallery `shuffle`, `border.gradientMask`, `pageSettings.csp.nonce`, PostHog `defaults`, Datadog us2.ddog-gov site, page-view opt-out for more analytics tools.

## 0.18.0 (2026-12-13)

- `pixels.set`/`remove` provider typed from the platform list (all 35, incl. COOKIEMUNCH, LUCIDA, consent tools); `PIXEL_PROVIDERS` export with kind/category.
- Schemas: consent.lucidaMode, consent.cmpTimeoutMs, cache.cloudflarePurgeMode, Songkick resolved artist (read-only).

## 0.17.0 (2026-12-13)

- Schemas regenerated: EVENTS import source `songkick` (bring your own Songkick key); pageSettings.cache (cdn, sMaxAge, staleWhileRevalidate, cloudflarePurge).

## 0.16.0 (2026-12-13)

- Schemas regenerated: page redirects, siteRecheckDays, media srcset/quality/priority, pages nav, subpages on custom domains; membership tiers, paid DMs, session packages, cart, currency prices; ASK paid questions; EVENTS/COLLECTION/TESTIMONIALS imports (Bandsintown, Shopify, Amazon Creators API, Google reviews, Trustpilot); waitlist leaderboard; linkSettings.attributionDays; short-link open-in-app; consent/analytics vendor fixes.

## 0.15.0 (2026-12-12)

- Schemas regenerated: share card templates (classic/cover/mini-page/featured), square variant, focal point, safe area, per-block share pages, share image host; canonical `verified` mode; RSS relative dates; MAP OpenStreetMap; per-device spacing; phone-only hero/card images; LINK glow focus; spam protection on POLL/TIP_JAR/PRODUCT; members-only per-plan unlock; subpages and posts.

## 0.14.0 (2026-12-12)

- Schemas regenerated: new block types EVENTS, RELEASE, COMMUNITY, ASK; deeper VIDEO, PRODUCT, NEWSLETTER and other blocks; page SEO settings (siteName, title suffix, canonical mode, verification tags, structured data, sitemap and AI-crawler controls, locked preview), share card and favicon/PWA settings; consent regions (EU/US/other modes), reopen and Do-not-sell links, consent records, Google Consent Mode v2, purchase and server-side conversion events; commerce: tax/VAT, gifts, installments, license keys, reviews, abandoned checkout.

## 0.13.0 (2026-12-12)

- Schemas regenerated: block `visibleTo` (everyone/members/nonMembers) with locked teaser; FORM/NEWSLETTER/BOOKING spam protection (`captcha`, `minSubmitSeconds`, `rateLimitPerHour`; captcha keys are bring-your-own per creator); FORM `file` fields and email notifications/auto-reply; NEWSLETTER double opt-in; BOOKING calendar invites, reminders and `seatsPerSlot`/party size; TIP_JAR goal and supporters wall; `pageSettings.consent` categories, bring-your-own consent tool (Cookie Munch, Cookiebot, OneTrust, Usercentrics, Termly, iubenda, TCF) and Global Privacy Control.

## 0.12.0 (2026-12-12)

- Schemas regenerated from current app source: config-depth round 2. Per-item hide/schedule, link target, rel and UTM, badges, highlight and focus/fit on list blocks; per-device block style, order and item visibility; theme focus, motion, sheet, toast, behaviour and commerce settings; TEXT typography and quote/callout variants; deeper RSS, FOLLOWERS, LATEST_POST, MAP, TABLE, LINK_MENU, LINK_SEARCH, BOOKING, FORM, QR and two-column layout options. `PRODUCT`/`TIP_JAR`/`BOOKING` `collectMessage` is now `'off' | 'optional' | 'required'` (saved booleans still load).

## 0.11.0 (2026-12-12)

- Schemas regenerated from current app source: `pageSettings.languageSwitcher.align`, `components.buttons.linkHover`, LINK `themeHover`, PROFILE_HEADER `coverBleedMobile`.

## 0.10.0 (2026-12-12)

- A non-JSON error response (e.g. a Cloudflare HTML 502 page) no longer becomes the error message: `message` is one line (`502 Bad Gateway from <url> (Cloudflare; the API is down or deploying)`), `code` comes from the status (`internal_error`, `bad_gateway`, `unavailable`, `gateway_timeout`) and `body` holds the raw text, truncated to 2000 characters. New `LinkyHubError.retryable`.
- Retries 429/502/503/504 and network errors with exponential backoff and jitter (about 2s, 6s, 18s, 54s) and `Retry-After`, for reads and keyed writes, with the same Idempotency-Key. New options `retryBudget` (default 90s) and `onRetry`; `maxRetries` now defaults to 4. A 500 is no longer retried. An empty `Idempotency-Key` header sends the write without one (never retried).
- `client.status()`: public `GET /api/v3/health` (falls back to `/api/health`), returns `{ up, status, latencyMs, apiVersion, body }`.

## 0.9.0 (2026-12-12)

- Schemas regenerated from current app source: 152 new block and theme settings (config-depth pass).

## 0.8.2 (2026-12-12)

- Schemas regenerated: `effects.controls` (apply effects to built-in controls such as carousel arrows).

## 0.8.1 (2026-12-12)

- CHANGELOG headings are dated at publish.

## 0.8.0 (2026-12-12)
- Offline validation covers the whole spec: `theme` (typography, components, look, surfaces, background, motion, responsive), `profile`, `seo`, `linkSettings`, `site`, `hideBranding`, with the server's numeric ranges, enums and colour format. Schemas are generated from the app source (`pageSchemas` export).
- Unknown fields, settings and block types (newer than this SDK) are warnings, not errors: `validateSpec(spec, { warnings })` collects them and the server decides.
- `validateSpec(spec, { schemas: { blockTypes, theme } })` validates against live `GET /block-types` and `GET /theme-schema` output instead of the bundled schemas.
- Block types regenerated from current source.

## 0.7.1 (2026-12-11)
- Block types regenerated from current source (card surfaces, feature card layouts, per-item accents).

## 0.7.0 (2026-12-11)
- Card surfaces, feature card layouts and per-item accents in block types.

## 0.6.0 (2026-12-11)
- Carousel navigation, video reels playback/captions/badges, section item width and aspect, scrollbar and unit descriptions in block types.

## 0.5.1 (2026-12-11)
- Colours: the offline validator accepts every colour format the API does (hex incl. `#rrggbbaa`, rgb/hsl/hwb/lab/lch/oklab/oklch, CSS names) via `format: "color"`. `isColor` and `COLOR_HELP` exported.

## 0.5.0 (2026-12-11)
- Uploads: 429s retried with the same Idempotency-Key; a long Retry-After throws with `retryAfter`. Large videos sent as the raw streamed body. `videoOptions` at any depth stripped before validation.

## 0.4.0 (2026-12-11)
- `null` clears a setting (offline validation and generated types accept it). LINK `textWrap` and SOCIAL `wrap` in block types; Dailymotion platform.

## 0.3.0 (2026-12-11)
- `pages.render`; resale platforms in block types.

## 0.2.0 (2026-12-11)
- Page as code: typed block union and offline validation generated from `/block-types`, `uploadMedia`/`uploadAvatar`/`uploadFont`/`uploadVideo`, `raw()`, retries only for safe or keyed requests honouring Retry-After dates, link UTM settings.

## 0.1.1 (2026-12-11)
- Proxy helpers (`@linkyhub/sdk/proxy`): keep redirects to the page on your own path. Idempotency-Key on every write.

## 0.1.0 (2026-12-11)
- First release: typed client for the Linky Hub API v3, generated from the OpenAPI spec.
