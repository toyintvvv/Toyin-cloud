FROM node:20-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV SQLITE_PATH=/data/data.sqlite

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    unzip \
    findutils \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Copy the project archive from the build context
COPY Toyin-Cloud.zip /tmp/Toyin-Cloud.zip

# Extract the actual application
RUN set -eux; \
    mkdir -p /tmp/extracted; \
    unzip -q /tmp/Toyin-Cloud.zip -d /tmp/extracted; \
    PACKAGE_FILE="$(find /tmp/extracted -type f -name package.json \
      -not -path '*/node_modules/*' | head -n 1)"; \
    if [ -z "$PACKAGE_FILE" ]; then \
      echo "ERROR: package.json not found inside Toyin-Cloud.zip"; \
      exit 1; \
    fi; \
    APP_DIR="$(dirname "$PACKAGE_FILE")"; \
    cp -a "$APP_DIR"/. /app/; \
    test -f /app/package.json; \
    test -f /app/src/server.js; \
    test -f /app/public/index.html; \
    rm -rf /tmp/extracted /tmp/Toyin-Cloud.zip

# Install production dependencies
RUN npm install --omit=dev --no-audit --no-fund

RUN mkdir -p /data && \
    chown -R node:node /app /data

VOLUME ["/data"]

EXPOSE 3000

USER node

CMD ["npm", "start"]
