# tvlogos-submit

Small service behind the "Submit a logo" form. Submissions wait in `/data/pending`
until approved on `/admin/` (protected by Cloudflare Access and checked again in
the service). Approving commits the logo, resized to max 512 px wide, plus a 120 px
WebP thumbnail to `countries/` and `thumbs/` with its own deploy key; the normal
Coolify deploy then publishes it. Rejected submissions are deleted after 30 days.

Runs with docker compose on the Coolify VM in `/opt/tvlogos-submit` (not in the
Coolify UI). Settings come from `/opt/tvlogos-submit/.env`.
