# web-manager en production : build Vite puis fichiers statiques servis par
# Caddy. Contexte de build = RACINE du monorepo (paquets partagés + lockfile) :
#   docker build -f apps/web-manager/Dockerfile --build-arg VITE_API_URL=https://… .
# Sur Railway : variable de service RAILWAY_DOCKERFILE_PATH=apps/web-manager/Dockerfile
# et VITE_API_URL (lue au BUILD, pas à l'exécution : Vite l'inscrit dans le JS).

FROM node:20-alpine AS build
WORKDIR /repo
RUN corepack enable && corepack prepare pnpm@9.9.0 --activate

# Manifestes d'abord : l'installation reste en cache tant qu'aucune
# dépendance ne change.
# Pas le tsconfig.json racine : il hérite d'Expo (apps mobiles), absent ici.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api-client/package.json packages/api-client/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/ui-tokens/package.json packages/ui-tokens/
COPY apps/web-manager/package.json apps/web-manager/
RUN pnpm install --frozen-lockfile --filter "@horaires/web-manager..."

COPY packages packages
COPY apps/web-manager apps/web-manager

ARG VITE_API_URL
RUN test -n "$VITE_API_URL" || (echo "VITE_API_URL manquant (adresse de l'API)" && exit 1)
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm --filter @horaires/web-manager build

FROM caddy:2-alpine
COPY apps/web-manager/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web-manager/dist /srv
# Railway fournit PORT ; 8080 en local.
ENV PORT=8080
EXPOSE 8080
