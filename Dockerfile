FROM node:20-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y unzip \
    && rm -rf /var/lib/apt/lists/*

# Change this to your actual ZIP filename
ARG ZIP_FILE=M-Toyin-Cloud-GitHub-Ready.zip

COPY ${ZIP_FILE} /tmp/project.zip

# Extract the project
RUN unzip -q /tmp/project.zip -d /app \
    && rm /tmp/project.zip

# Install dependencies
RUN npm install --omit=dev

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
