# Imagem de desenvolvimento local (usada pelo docker-compose.yml).
# Fica fora da raiz de propósito: um Dockerfile na raiz faria o Railway trocar o
# builder e ignorar o "npm run start:prod" configurado no deploy.
FROM node:24-slim

# O Prisma precisa do OpenSSL para carregar o query engine.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependências primeiro (cache de camada). O postinstall roda "prisma generate",
# por isso o schema entra antes do npm ci.
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev

COPY . .

EXPOSE 3333
CMD ["node", "src/server.js"]
