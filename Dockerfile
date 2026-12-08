FROM node:20-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV SQLITE_PATH=/data/data.sqlite
ENV npm_config_build_from_source=true

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    build-essential && \
    rm -rf /var/lib/apt/lists/*

COPY package.json ./

RUN npm install --omit=dev --no-audit --no-fund --verbose

COPY . .

RUN mkdir -p /data && \
    chown -R node:node /app /data

VOLUME ["/data"]

EXPOSE 3000

USER node

CMD ["npm", "start"]
