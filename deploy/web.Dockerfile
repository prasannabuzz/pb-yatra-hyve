# YatraHyve customer web, operations admin, CMS and Business (agency portal) SPAs, served by nginx. API is reverse-proxied on /api.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/cms/package.json apps/cms/
COPY apps/business/package.json apps/business/
RUN npm ci --workspace @yatrahyve/web --workspace @yatrahyve/admin --workspace @yatrahyve/cms --workspace @yatrahyve/business --include-workspace-root
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/ui packages/ui
COPY apps/web apps/web
COPY apps/admin apps/admin
COPY apps/cms apps/cms
COPY apps/business apps/business
# 7.1: the languages the consumer site and the Business portal offer, e.g. `en,ne`. Unset: English only. Set the
# API's SITE_LANGUAGES to the same list (hreflang and the sitemap). See docs/languages.md.
ARG VITE_LANGUAGES=en
ENV VITE_LANGUAGES=$VITE_LANGUAGES
# The web build also bundles the admin console source for /preview/admin (enabled only with VITE_DESIGN_PREVIEW=true).
RUN npm run build --workspace @yatrahyve/web && npm run build --workspace @yatrahyve/admin && npm run build --workspace @yatrahyve/cms && npm run build --workspace @yatrahyve/business

FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /srv/web
COPY --from=build /app/apps/admin/dist /srv/admin
COPY --from=build /app/apps/cms/dist /srv/cms
COPY --from=build /app/apps/business/dist /srv/business
EXPOSE 8080 8081 8082 8083
