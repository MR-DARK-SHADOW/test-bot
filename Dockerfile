FROM node:24-bookworm-slim
# youtube-dl-exec needs Python 3.11+
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 8000
CMD ["node", "index.js"]
