FROM node:20-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y unzip findutils \
    && rm -rf /var/lib/apt/lists/*

COPY . /tmp/source/

RUN ZIP_FILE=$(find /tmp/source -maxdepth 1 -type f -name "*.zip" | head -n 1) \
    && if [ -z "$ZIP_FILE" ]; then echo "ERROR: No ZIP found"; exit 1; fi \
    && unzip -q "$ZIP_FILE" -d /tmp/extracted \
    && PACKAGE_FILE=$(find /tmp/extracted -name package.json -type f | head -n 1) \
    && if [ -z "$PACKAGE_FILE" ]; then echo "ERROR: package.json not found inside ZIP"; exit 1; fi \
    && APP_DIR=$(dirname "$PACKAGE_FILE") \
    && cp -a "$APP_DIR"/. /app/ \
    && rm -rf /tmp/source /tmp/extracted

RUN npm install --omit=dev --no-audit --no-fund

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
