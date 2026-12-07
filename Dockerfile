# M•Toyin Cloud production app image
FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000 \
    SQLITE_PATH=/data/data.sqlite

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends unzip findutils python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# The GitHub repository stores the full project inside Toyin-cloud.zip.
COPY Toyin-cloud.zip /tmp/Toyin-cloud.zip

RUN set -eux; \
    mkdir -p /tmp/extracted; \
    unzip -q /tmp/Toyin-cloud.zip -d /tmp/extracted; \
    PACKAGE_FILE="$(find /tmp/extracted -type f -name package.json | head -n 1)"; \
    test -n "$PACKAGE_FILE"; \
    APP_DIR="$(dirname "$PACKAGE_FILE")"; \
    cp -a "$APP_DIR"/. /app/; \
    test -f /app/src/server.js; \
    test -f /app/public/index.html; \
    rm -rf /tmp/extracted /tmp/Toyin-cloud.zip

RUN npm install --omit=dev --no-audit --no-fund \
    && npm cache clean --force \
    && apt-get purge -y --auto-remove python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /data && chown -R node:node /app /data
VOLUME ["/data"]
EXPOSE 3000
USER node

CMD ["npm", "start"]
