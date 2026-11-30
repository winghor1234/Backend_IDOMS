# Multi-stage build for better optimization
# node:22-alpine base (avoids oven/bun Docker Hub timeouts); Bun CLI via npm for bun.lock.
FROM node:22-alpine AS base

WORKDIR /app

# openssl: Prisma engines; postgresql-client: DB debugging
RUN apk add --no-cache \
    openssl \
    ca-certificates \
    iputils \
    busybox-extras \
    postgresql-client \
    gzip \
  && npm install -g pm2 bun

# Dependencies stage
FROM base AS dependencies

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Build stage
FROM dependencies AS builder

COPY . .

# prisma.config.ts allows generate without a live DATABASE_URL
RUN bunx prisma generate
RUN bun run build

# Production stage
FROM base AS production

ENV NODE_ENV=production

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production \
  && bun pm cache rm

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/ecosystem.config.cjs ./ecosystem.config.cjs
COPY --from=builder /app/docker/entrypoint.sh ./docker/entrypoint.sh

# Bundled default images (country flags + demo-seed photos).
# `dist/` resolves them at `../assets` relative to itself, and app.ts mounts `/static/flags`
# straight off this dir — omitting it 404s every flag.
COPY --from=builder /app/assets ./assets

# Prisma CLI is a devDependency; keep it for RUN_MIGRATIONS=true
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

RUN chmod +x ./docker/entrypoint.sh \
  && mkdir -p pm2-logs logs uploads

EXPOSE 8080

ENTRYPOINT ["./docker/entrypoint.sh"]
CMD ["pm2-runtime", "start", "ecosystem.config.cjs"]
