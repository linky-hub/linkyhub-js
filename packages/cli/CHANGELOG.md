# Changelog: @linkyhub/cli

## 0.15.0 (2026-12-14)

- Uses @linkyhub/sdk 0.19.0 schemas.

## 0.14.1 (2026-12-13)

- `preview --consent undecided` with a consent tool (CMP) shows the tool's regional default, as the live page does: opt-out regions load analytics/marketing, opt-in regions block them (the tool's own config decides at runtime). An unconnected tool in an opt-out region falls back after `cmpTimeoutMs`. `consent.lucidaMode: cookieless` loads Lucida cookieless until analytics is granted.

## 0.14.0 (2026-12-13)

- `linkyhub pixels list|set|remove`; `pixels` section in page specs (pull/plan/apply, `--prune`).
- `preview --consent accepted|rejected|undecided [--region eu|us|other]`: banner and loaded/blocked scripts.
- `pull` omits null fields; `validate` accepts null and suggests the right path for misplaced settings.

## 0.13.0 (2026-12-13)

- Uses @linkyhub/sdk 0.17.0 schemas.

## 0.12.0 (2026-12-13)

- Uses @linkyhub/sdk 0.16.0 schemas.

## 0.11.0 (2026-12-12)

- Uses @linkyhub/sdk 0.15.0 schemas.

## 0.10.0 (2026-12-12)

- Uses @linkyhub/sdk 0.14.0 schemas.

## 0.9.0 (2026-12-12)

- Uses @linkyhub/sdk 0.13.0 schemas (members-only blocks, spam protection, form uploads/notifications, double opt-in, booking invites/seats, tip goal, consent tools).

## 0.8.0 (2026-12-12)

- Depends on `@linkyhub/sdk` ^0.12.0 (config-depth round 2 page, theme and block settings).

## 0.7.1 (2026-12-12)

- Depends on `@linkyhub/sdk` ^0.11.0 (new page, theme and block settings).

## 0.7.0 (2026-12-12)

- A non-JSON API error (e.g. a Cloudflare 502 page) prints one line: `linkyhub: 502 Bad Gateway from <url> (Cloudflare; the API is down or deploying). Try again shortly.` The raw body only with `--debug`; with `--json`, `{"error":"bad_gateway","status":502,"retryable":true}` on stderr.
- Retries 502/503/504 and network errors for up to ~90s (@linkyhub/sdk 0.10.0), printing `retrying in Ns (502)…` on stderr (a JSON line under `--json`); stdout stays clean.
- `linkyhub status [--json]`: is the API up, latency, API version; exits 1 when down.

## 0.6.0 (2026-12-12)

- Bundles SDK 0.9.0 schemas (152 new block and theme settings); `validate`, `plan`, `apply` and `types` cover them.

## 0.5.2 (2026-12-12)

- Bundles SDK 0.8.2 schemas (`effects.controls`).

## 0.5.1 (2026-12-12)

- `plan` ignores key order inside objects (drafts come back reordered) and no longer prints a section header with no changed fields.
- CHANGELOG headings are dated at publish.

## 0.5.0 (2026-12-12)
- `validate`, `plan` and `apply` check theme, profile, SEO and link settings offline too (ranges, enums, colour format), not only blocks (@linkyhub/sdk 0.8.0).
- Unknown fields, settings and block types only warn (in yellow); the server decides.
- `--schema live` validates against the API's `GET /block-types` and `GET /theme-schema` instead of the bundled schemas.
- `linkyhub --version` (also `-v`, `-V`, `version`) prints the CLI and SDK versions.

## 0.4.5 (2026-12-11)
- @linkyhub/sdk 0.7.1 (regenerated block types).

## 0.4.4 (2026-12-11)
- @linkyhub/sdk 0.7.0: card surfaces, feature card layouts, per-item accents.

## 0.4.3 (2026-12-11)
- @linkyhub/sdk 0.6.0: carousel navigation, reels playback, section item size, colour formats.

## 0.4.2 (2026-12-11)
- A long rate limit (e.g. video uploads) is waited out and resumes from the upload cache. `videoOptions` next to a video sets its options at any depth. With ffmpeg on PATH, videos are trimmed/scaled locally first.

## 0.4.1 (2026-12-11)
- Local SVG icons in emoji fields (e.g. `clickEmoji`) are uploaded too.

## 0.4.0 (2026-12-11)
- `--prune-fields`; `null` on a setting clears it; plan/apply warnings in yellow; apply prints this apply's revision and publish time.

## 0.3.0 (2026-12-11)
- Local media anywhere in the spec (bare relative paths too; plan uploads nothing), video trim options, `media upload` and `preview` commands. Only file/URL fields are uploaded; a title naming a file stays text.

## 0.2.1 (2026-12-11)
- Finds the page without `--page` (main page, else the only page; lists ids when there are several).

## 0.2.0 (2026-12-11)
- Page as code: `pull`, `plan`, `apply`, `validate`, `types`; uploads local fonts, videos and posters through a content-hash cache; proxy snippets and `site check`.

## 0.1.0 (2026-12-11)
- First release: `login`, `whoami` and raw API calls.
