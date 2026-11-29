FROM platformatic/node-caged:26-slim AS manifests
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN npm install --global --ignore-scripts pnpm@12.21.0
ENV PNPM_CONFIG_ENABLE_GLOBAL_VIRTUAL_STORE=false
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/8mb/package.json apps/8mb/package.json
COPY packages/request-body/package.json packages/request-body/package.json
COPY packages/ui/package.json packages/ui/package.json

FROM manifests AS production-dependencies
RUN pnpm --filter @harrhy/8mb... install --frozen-lockfile --config.enable-global-virtual-store=false --prod

FROM manifests AS build
RUN pnpm --filter @harrhy/8mb... install --frozen-lockfile --config.enable-global-virtual-store=false
COPY apps/8mb ./apps/8mb
COPY packages/request-body ./packages/request-body
COPY packages/ui ./packages/ui
RUN pnpm --filter @harrhy/8mb run build

# Overlay built sources without replacing the production workspace links.
RUN find apps packages -type d -name node_modules -prune -exec rm -rf {} +

FROM platformatic/node-caged:26-slim
RUN groupadd --gid 1000 node && useradd --uid 1000 --gid node --create-home node
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
ARG VCS_REF=local
ENV NODE_ENV=production PORT=5188 APP_REVISION=${VCS_REF} DIAGNOSTICS_DB_FILE=/app/data/diagnostics.sqlite
WORKDIR /app
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node tsconfig.base.json ./tsconfig.base.json
COPY --from=production-dependencies --chown=node:node /app/apps/8mb ./apps/8mb
COPY --from=build --chown=node:node /app/apps/8mb ./apps/8mb
COPY --from=production-dependencies --chown=node:node /app/packages/request-body ./packages/request-body
COPY --from=build --chown=node:node /app/packages/request-body ./packages/request-body
COPY --from=production-dependencies --chown=node:node /app/packages/ui ./packages/ui
COPY --from=build --chown=node:node /app/packages/ui ./packages/ui
RUN mkdir -p /app/data && chown node:node /app/data
WORKDIR /app/apps/8mb
USER node
EXPOSE 5188
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:5188/8mb/').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "--env-file-if-exists=.env", "--import", "remix/node-tsx", "server.ts"]
