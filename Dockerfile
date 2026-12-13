# syntax=docker/dockerfile:1
# Claude Watcher: web panel and Telegram bot for the Claude Code sessions of the host.
# The container reads the host's ~/.claude (mounted at /claude). See compose.yaml for why it
# needs the host network and the host PID namespace.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.web.json vite.config.ts ./
COPY src ./src
COPY clients ./clients
COPY web ./web
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production \
    CLAUDE_CONFIG_DIR=/claude \
    HOST=127.0.0.1 \
    PORT=4317 \
    ENABLE=web
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/clients ./clients
# any UID works: compose runs it as the host user, so files in ~/.claude stay theirs
USER node
EXPOSE 4317
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- --header "Host: 127.0.0.1:${PORT}" "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1
CMD ["node", "dist/src/main.js"]
