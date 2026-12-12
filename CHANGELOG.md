# Changelog: @linkyhub/sdk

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
