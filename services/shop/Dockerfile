# NexaMart2 marketplace. One image, two services: `shop` (NEXAMART2_BUILD=vulnerable) and `shop-secure`
# (NEXAMART2_BUILD=secure). Runs as uid 10001 with a read-only root filesystem (see docker-compose.yml).
FROM node:24.22.3-bookworm-slim
ENV NODE_ENV=production
WORKDIR /srv/shop
COPY services/shop/package.json services/shop/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY services/shop/src ./src
COPY services/shop/views ./views
COPY services/shop/public ./public
COPY services/shop/test ./test
RUN groupadd --gid 10001 nm2 && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin nm2
USER 10001:10001
EXPOSE 3000 3100
HEALTHCHECK --interval=5s --timeout=4s --retries=30 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "src/server.js"]
