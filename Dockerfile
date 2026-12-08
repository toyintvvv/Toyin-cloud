FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV SQLITE_PATH=/data/data.sqlite

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

COPY . .

RUN if [ -f package.json ]; then \
      npm install --omit=dev --no-audit --no-fund; \
    elif [ -f server/package.json ]; then \
      cd server && npm install --omit=dev --no-audit --no-fund; \
    else \
      echo "ERROR: package.json not found. Check project structure." && exit 1; \
    fi

RUN mkdir -p /data && chown -R node:node /app /data

USER node

EXPOSE 3000

CMD ["sh", "-c", "if [ -f package.json ]; then npm start; else cd server && npm start; fi"]
