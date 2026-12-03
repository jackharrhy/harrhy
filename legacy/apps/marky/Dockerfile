FROM platformatic/node-caged:26-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN npm install --global --ignore-scripts pnpm@12.21.0
ENV PNPM_CONFIG_ENABLE_GLOBAL_VIRTUAL_STORE=false
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/marky/package.json apps/marky/package.json
COPY packages/identity/package.json packages/identity/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm --filter @harrhy/marky... install --frozen-lockfile --config.enable-global-virtual-store=false --prod
COPY apps/marky ./apps/marky
COPY packages/identity ./packages/identity
COPY packages/ui ./packages/ui

FROM platformatic/node-caged:26-slim
RUN groupadd --gid 1000 node && useradd --uid 1000 --gid node --create-home node
ENV NODE_ENV=production PORT=44100 MARKY_CONTENT_DIR=/app/data/content MARKY_SESSION_DIR=/app/data/sessions
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node tsconfig.base.json ./tsconfig.base.json
COPY --from=build --chown=node:node /app/apps/marky ./apps/marky
COPY --from=build --chown=node:node /app/packages/identity ./packages/identity
COPY --from=build --chown=node:node /app/packages/ui ./packages/ui
RUN mkdir -p /app/data/content /app/data/sessions && chown -R node:node /app/data
WORKDIR /app/apps/marky
USER node
EXPOSE 44100
CMD ["npm", "start"]
