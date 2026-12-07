FROM node:20-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y unzip findutils \
    && rm -rf /var/lib/apt/lists/*

COPY . /tmp/source/

RUN ZIP_FILE=$(find /tmp/source -maxdepth 1 -type f -name "*.zip" | head -n 1) \
    && if [ -z "$ZIP_FILE" ]; then echo "ERROR: No ZIP file found in repository root"; exit 1; fi \
    && unzip -q "$ZIP_FILE" -d /app \
    && rm -rf /tmp/source

RUN npm install --omit=dev

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
