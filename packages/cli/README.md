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

Writes carry an `Idempotency-Key`, and safe calls are retried on 429/5xx. Reference: https://linkyhub.net/docs
