FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json tsconfig.json tsconfig.base.json vitest.config.ts ./
COPY packages ./packages
COPY apps ./apps
COPY prisma ./prisma
COPY tests ./tests
COPY scripts ./scripts
RUN npm ci
RUN npm run db:generate && npm run build && npm test

FROM build AS migration
RUN chown -R node:node /app
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM build AS production-dependencies
RUN npm prune --omit=dev

FROM base AS runtime
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=3000
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/packages ./packages
COPY --from=build --chown=node:node /app/apps ./apps
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --chown=node:node compose.registry.yaml .env.registry.example /app/install/
COPY --chown=node:node deploy/update-registry.sh /app/install/update-registry.sh
COPY --chown=node:node deploy/split-site.sh deploy/new-client.sh /app/install/
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
