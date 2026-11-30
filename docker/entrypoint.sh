#!/bin/sh
set -e

# Bundled default images (country flags served at `/static/flags` by app.ts, and the demo-seed
# photos) ship as part of the image, copied by `docker/Dockerfile`'s production stage. If that
# copy is ever dropped again, every flag silently 404s instead of failing where anyone would
# notice — so fail the boot loudly instead, before pm2 ever takes traffic.
if [ ! -d "assets/images/flags" ] || [ -z "$(ls -A assets/images/flags 2>/dev/null)" ]; then
  echo "[entrypoint] FATAL: assets/images/flags is missing or empty — the image was built without bundled assets (see docker/Dockerfile's 'COPY --from=builder /app/assets ./assets')." >&2
  exit 1
fi

# Apply pending migrations before starting — but only for the process that opts in
# (the API), so the worker container doesn't race it. Set RUN_MIGRATIONS=true on
# exactly one service.
if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  echo "[entrypoint] Applying database migrations…"
  bunx prisma migrate deploy
fi

echo "[entrypoint] Starting: $*"
exec "$@"
