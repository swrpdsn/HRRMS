# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY apps/api/package.json apps/api/package-lock.json* ./
RUN npm ci --omit=dev && cp -R node_modules /prod_node_modules && npm ci

FROM deps AS build
WORKDIR /app
COPY apps/api ./
RUN npx prisma generate && npx tsc --noEmit && npx nest build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home --uid 10001 app
ENV NODE_ENV=production
COPY --from=deps /prod_node_modules ./node_modules
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY --from=build /app/dist ./dist
COPY apps/api/prisma ./prisma
COPY apps/api/package.json ./
USER app
EXPOSE 4000
# Migrations are applied by the deploy job, not on container start, so that a
# rolling restart of three replicas does not run three migrations at once.
CMD ["node", "dist/main.js"]
