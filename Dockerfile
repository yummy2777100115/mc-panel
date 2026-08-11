FROM node:22.23.1-bookworm-slim AS dependencies

WORKDIR /app
RUN apt-get update \
  && apt-get install --no-install-recommends -y python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
  && npm cache clean --force

FROM node:22.23.1-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=5000 \
    DATABASE_FILE=/data/panel.db

WORKDIR /app
RUN groupadd --gid 10001 panel \
  && useradd --uid 10001 --gid panel --create-home --home-dir /home/panel \
    --shell /usr/sbin/nologin panel \
  && mkdir -p /data \
  && chown panel:panel /app /data

COPY --from=dependencies --chown=panel:panel /app/node_modules ./node_modules
COPY --chown=panel:panel package.json server.js app.js config.js ./
COPY --chown=panel:panel apps ./apps
COPY --chown=panel:panel middleware ./middleware
COPY --chown=panel:panel public ./public
COPY --chown=panel:panel routes ./routes
COPY --chown=panel:panel security ./security
COPY --chown=panel:panel services ./services
COPY --chown=panel:panel storage ./storage

USER panel
EXPOSE 5000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:5000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "server.js"]
