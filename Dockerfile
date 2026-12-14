FROM node:24.23.0-alpine3.25@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54

WORKDIR /app
ARG PANEL_BUILD_REVISION
ENV PANEL_BUILD_REVISION=$PANEL_BUILD_REVISION

ENV NODE_ENV=production
ENV HOST=127.0.0.1
ENV PORT=3000
ENV DATA_DIR=/data

COPY --chown=0:0 package.json ./
COPY --chown=0:0 src ./src
COPY --chown=0:0 public ./public

RUN mkdir -p /data /run/panel-key && chown node:node /data /run/panel-key

USER node

EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/session/status').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "src/server.js"]
