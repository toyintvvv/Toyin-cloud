# M•Toyin Cloud production web application
FROM node:20-bookworm-slim

ENV NODE_ENV=production \\
    PORT=3000 \\
    SQLITE_PATH=/data/data.sqlite

WORKDIR /app

# better-sqlite3 may need a native build on platforms without a matching prebuilt binary.
RUN apt-get update \\
    && apt-get install -y --no-install-recommends python3 make g++ \\
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY src ./src
COPY public ./public
COPY README.md ./

RUN mkdir -p /data \\
    && chown -R node:node /app /data \\
    && apt-get purge -y --auto-remove python3 make g++ \\
    && rm -rf /var/lib/apt/lists/*

VOLUME ["/data"]
EXPOSE 3000
USER node
CMD ["npm", "start"]
