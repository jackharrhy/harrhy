ARG CELLD_IMAGE=ghcr.io/jackharrhy/celld@sha256:dfea10316af715b6540c4d2257182537e5bc620b072310273c54d5cbd929820a
FROM ${CELLD_IMAGE} AS celld

FROM node:26-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68 AS manifests
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN npm install --global --ignore-scripts pnpm@12.21.0
ENV PNPM_CONFIG_ENABLE_GLOBAL_VIRTUAL_STORE=false
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/worldview/package.json ./apps/worldview/
COPY packages/identity/package.json ./packages/identity/
COPY packages/json-schema/package.json ./packages/json-schema/
COPY packages/live-state/package.json ./packages/live-state/
COPY packages/maps-editor/package.json ./packages/maps-editor/
COPY packages/maps-protocol/package.json ./packages/maps-protocol/
COPY packages/maps-renderer/package.json ./packages/maps-renderer/
COPY packages/mcp/package.json ./packages/mcp/
COPY packages/request-body/package.json ./packages/request-body/
COPY packages/result/package.json ./packages/result/
COPY packages/schmovement/package.json ./packages/schmovement/
COPY packages/ui/package.json ./packages/ui/
COPY packages/webmcp/package.json ./packages/webmcp/

FROM manifests AS dependencies
RUN pnpm --filter @harrhy/worldview... install --frozen-lockfile --config.enable-global-virtual-store=false

FROM manifests AS build
# Shared Maps builds need root tsrs; runtime dependencies remain in the prior stage.
RUN pnpm --filter @harrhy/worldview... --filter . install --frozen-lockfile --config.enable-global-virtual-store=false
COPY tsconfig.base.json ./
COPY apps/worldview ./apps/worldview
COPY packages/identity ./packages/identity
COPY packages/json-schema ./packages/json-schema
COPY packages/live-state ./packages/live-state
COPY packages/maps-editor ./packages/maps-editor
COPY packages/maps-protocol ./packages/maps-protocol
COPY packages/maps-renderer ./packages/maps-renderer
COPY packages/mcp ./packages/mcp
COPY packages/request-body ./packages/request-body
COPY packages/result ./packages/result
COPY packages/schmovement ./packages/schmovement
COPY packages/ui ./packages/ui
COPY packages/webmcp ./packages/webmcp
RUN pnpm --filter @harrhy/worldview-renderer run build \
  && pnpm --filter @harrhy/maps-editor run build \
  && pnpm --filter @harrhy/maps-protocol run build \
  && pnpm --filter @harrhy/worldview run build:client

# Overlay built sources without replacing the runtime workspace links.
RUN find apps packages -type d -name node_modules -prune -exec rm -rf {} +

FROM node:26-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV CELLD_ADDR=0.0.0.0:8790
ENV CELLD_INTERNAL_ADDR=127.0.0.1:8791
ENV CELLD_BUCKET=sqlite:///app/.celld/object-store/objects.sqlite3
ENV CELLD_DURABILITY=bucket
ENV CELLD_WATCH=/app/.celld/state
WORKDIR /app/apps/worldview
ARG CELLD_IMAGE
LABEL dev.jackharrhy.worldview.celld-image=${CELLD_IMAGE}
COPY --from=celld /usr/local/bin/celld /usr/local/bin/celld
COPY --from=dependencies --chown=node:node /app/node_modules /app/node_modules
COPY --from=dependencies --chown=node:node /app/package.json /app/
COPY --from=build --chown=node:node /app/tsconfig.base.json /app/
COPY --from=dependencies --chown=node:node /app/apps/worldview /app/apps/worldview
COPY --from=build --chown=node:node /app/apps/worldview /app/apps/worldview
COPY --from=dependencies --chown=node:node /app/packages/identity /app/packages/identity
COPY --from=build --chown=node:node /app/packages/identity /app/packages/identity
COPY --from=dependencies --chown=node:node /app/packages/json-schema /app/packages/json-schema
COPY --from=build --chown=node:node /app/packages/json-schema /app/packages/json-schema
COPY --from=dependencies --chown=node:node /app/packages/live-state /app/packages/live-state
COPY --from=build --chown=node:node /app/packages/live-state /app/packages/live-state
COPY --from=dependencies --chown=node:node /app/packages/maps-editor /app/packages/maps-editor
COPY --from=build --chown=node:node /app/packages/maps-editor /app/packages/maps-editor
COPY --from=dependencies --chown=node:node /app/packages/maps-protocol /app/packages/maps-protocol
COPY --from=build --chown=node:node /app/packages/maps-protocol /app/packages/maps-protocol
COPY --from=dependencies --chown=node:node /app/packages/maps-renderer /app/packages/maps-renderer
COPY --from=build --chown=node:node /app/packages/maps-renderer /app/packages/maps-renderer
COPY --from=dependencies --chown=node:node /app/packages/mcp /app/packages/mcp
COPY --from=build --chown=node:node /app/packages/mcp /app/packages/mcp
COPY --from=dependencies --chown=node:node /app/packages/request-body /app/packages/request-body
COPY --from=build --chown=node:node /app/packages/request-body /app/packages/request-body
COPY --from=dependencies --chown=node:node /app/packages/result /app/packages/result
COPY --from=build --chown=node:node /app/packages/result /app/packages/result
COPY --from=dependencies --chown=node:node /app/packages/schmovement /app/packages/schmovement
COPY --from=build --chown=node:node /app/packages/schmovement /app/packages/schmovement
COPY --from=dependencies --chown=node:node /app/packages/ui /app/packages/ui
COPY --from=build --chown=node:node /app/packages/ui /app/packages/ui
COPY --from=dependencies --chown=node:node /app/packages/webmcp /app/packages/webmcp
COPY --from=build --chown=node:node /app/packages/webmcp /app/packages/webmcp
RUN mkdir -p /app/.celld \
  && chmod +x /app/apps/worldview/scripts/start-celld.sh \
  && chown -R node:node /app/.celld
USER node
EXPOSE 8790
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8790/').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["/app/apps/worldview/scripts/start-celld.sh"]
