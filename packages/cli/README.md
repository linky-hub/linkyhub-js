# @linkyhub/cli

```sh
npm i -g @linkyhub/cli
linkyhub login ak_…                  # or set LINKYHUB_API_KEY
```

## Page as code

```sh
linkyhub pull [--page id] > page.json
linkyhub validate -f page.json        # offline: blocks, theme, profile, SEO, link settings (--schema live: the API's schemas)
linkyhub plan -f page.json [--prune] [--prune-fields]   # warnings (title_truncated, socials_wrap_at_390) print in yellow
linkyhub apply -f page.json [--prune] [--prune-fields] [--draft] [--yes]   # null on a setting clears it
linkyhub types                        # every block type
linkyhub types LINK                   # its settings schema
```

`apply` shows the plan and asks before changing anything (pass `--yes` in CI). `--draft` saves a draft and prints a preview URL. Any file or URL field in the spec (key ending in url, src, image, avatar, poster, font, file, logo or icon) that names an existing media file (`./a.png`, `img/a.png`, `/abs/clip.mp4`, `~/font.woff2`), resolved against the spec's folder, is uploaded on `apply` to the right endpoint (images `/media`, fonts `/media/fonts`, videos `/media/videos`) and cached by content hash in `.linkyhub/cache.json`. `plan` uploads nothing and says how many files `apply` will upload. Video trim options: a `"videoOptions": { "start", "duration", "width", "mute" }` object next to the video field, or `--video-start/--video-duration/--video-width/--mute`. `apply --draft --screenshot out.png` also saves an image of the draft. Every command takes `--json`.

    linkyhub media upload logo.png clip.mp4 --video-duration 6 --mute   # prints URLs
    linkyhub preview --draft --out page.png --width 390 --height full --scheme dark

## Consent and pixels

```sh
linkyhub pixels list                                   # connected pixels and consent tools, and every provider
linkyhub pixels set META 1234567890                    # add or change one
linkyhub pixels set GA4 G-ABC123 --extra '{"category":"analytics"}'   # provider fields and consent category
linkyhub pixels remove META
linkyhub preview --consent undecided --region eu [-f page.json]       # banner shown? which scripts load or are blocked
```

The consent banner is `theme.components.pageSettings.consent` in the spec; pixels are a top-level `"pixels": [{ "provider", "pixelId", "extra"? }]` array. `pull` writes both (and leaves out top-level fields that are null), `validate` checks both, and `plan`/`apply` sync pixels through `/pixels` (removals only with `--prune`). Pixels belong to the account's main page, so don't combine a `pixels` section with `--page`. `preview --consent accepted|rejected|undecided --region eu|us|other` works offline from the spec (or the live page) using the same rules as the page: the region picks opt-in, opt-out or none, Google tags load at once in Consent Mode, a chosen consent tool must be connected as a pixel, and every other pixel waits for its category (`analytics` or `marketing`). A setting in the wrong place warns with where it belongs: `did you mean theme.components.pageSettings.consent?`

## Your own domain

```sh
linkyhub proxy --platform nginx --path /links --write nginx-linkyhub.conf   # also cloudflare-worker, vercel, next, caddy
linkyhub site check https://yoursite.com/links                              # alias: proxy check
```

`site check` runs the server check and, from your machine, fetches the URL with and without a trailing slash to catch redirects off the path, cookies and a canonical that isn't on your domain.

## Any API call

```sh
linkyhub get /links
linkyhub post /links '{"title":"Shop","url":"https://example.com"}'
```

Writes carry an `Idempotency-Key`, so every call is retried on 429/502/503/504 and network errors, with backoff, for up to ~90s (`retrying in 6s (502)…` on stderr). A non-JSON error such as a Cloudflare 502 page prints one line (`linkyhub: 502 Bad Gateway from <url> (Cloudflare; the API is down or deploying). Try again shortly.`); `--debug` adds the raw body, and `--json` writes `{"error":"bad_gateway","status":502,"retryable":true}` to stderr instead. Reference: https://linkyhub.net/docs

## Status

```sh
linkyhub status          # up  200  84 ms  API 3.0.0, plus database and cache checks
linkyhub status --json   # { up, status, latencyMs, apiVersion, body }
```

No sign-in needed; exits 1 when the API is down.
