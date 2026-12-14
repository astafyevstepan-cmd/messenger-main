# Образ со всеми языками для ботов (Python, Java, C, C++, C#, Ruby, PHP).
#
# Обычный Node.js-образ на Render содержит только Node.js, поэтому на нём
# доступны только боты на JavaScript. Если нужны остальные языки, переключи
# сервис на Docker (Render → Settings → Runtime: Docker) или используй этот
# Dockerfile локально:
#
#   docker build -t messenger .
#   docker run -p 3000:3000 -e JWT_SECRET=... messenger
#
# В render.yaml для Docker-деплоя замени `runtime: node` на `runtime: docker`
# и убери `buildCommand`/`startCommand` (они не нужны).

FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    DATA_DIR=/tmp/messenger-data \
    PYTHONIOENCODING=utf-8 \
    PYTHONUNBUFFERED=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      python3 \
      build-essential \
      default-jdk-headless \
      mono-mcs \
      mono-runtime \
      php-cli \
      ruby \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 3000
CMD ["node", "server.js"]
