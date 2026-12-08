FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV SQLITE_PATH=/data/data.sqlite

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

COPY package.json ./

COPY package-lock.json* ./

RUN npm install --omit=dev --no-audit --no-fund

COPY . .

RUN mkdir -p /data && \
    chown -R node:node /app /data

USER node

EXPOSE 3000

CMD ["npm", "start"]
