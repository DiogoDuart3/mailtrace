FROM oven/bun:1-alpine AS builder
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build:web

FROM oven/bun:1-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY src ./src
COPY --from=builder /app/dist ./dist

RUN mkdir -p /data
ENV DATABASE_PATH=/data/mailtrace.sqlite
ENV PORT=3000
ENV SMTP_RELAY_PORT=2525

EXPOSE 3000 2525

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["bun", "run", "src/index.ts"]
