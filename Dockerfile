# Stage 1: generate the HTML pages, search index and sitemap from the logo folders.
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY build ./build
COPY countries ./countries
COPY thumbs ./thumbs
COPY google*.html ./
RUN node build/build.mjs

# Stage 2: serve it. Logo files keep their existing paths.
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY countries /usr/share/nginx/html/countries
COPY thumbs /usr/share/nginx/html/thumbs
COPY misc /usr/share/nginx/html/misc
COPY logos-manifest.json /usr/share/nginx/html/logos-manifest.json
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 80
