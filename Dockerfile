FROM node:20-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV SQLITE_PATH=/data/data.sqlite

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY . /build-context/

RUN set -eux; \
    PACKAGE_FILE="$(find /build-context -type f -name package.json \
      -not -path '*/node_modules/*' \
      -not -path '*/.git/*' | head -n 1)"; \
    if [ -z "$PACKAGE_FILE" ]; then \
      echo "ERROR: package.json not found in build context"; \
      exit 1; \
    fi; \
    APP_DIR="$(dirname "$PACKAGE_FILE")"; \
    cp -a "$APP_DIR"/. /app/; \
    test -f /app/package.json; \
    test -f /app/src/server.js; \
    test -f /app/public/index.html

RUN npm install --omit=dev --no-audit --no-fund

RUN mkdir -p /data && \
    chown -R node:node /app /data

VOLUME ["/data"]

EXPOSE 3000

USER node

CMD ["npm", "start"]
