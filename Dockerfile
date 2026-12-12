# Toyin Cloud web application
FROM node:20-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV SQLITE_PATH=/data/data.sqlite \
    DATA_DIR=/data \
    REQUIRE_PERSISTENT_DATA=true

# Compile native Node modules such as better-sqlite3 during image build.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ util-linux ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY src ./src
COPY scripts ./scripts
COPY public ./public
COPY README.md ./
COPY entrypoint.sh ./entrypoint.sh

RUN chmod +x ./entrypoint.sh && mkdir -p /data && chown -R node:node /app /data && apt-get purge -y --auto-remove python3 make g++ && rm -rf /var/lib/apt/lists/*

VOLUME ["/data"]
EXPOSE 3000
USER root
ENTRYPOINT ["/app/entrypoint.sh"]
