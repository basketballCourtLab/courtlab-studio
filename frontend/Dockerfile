# Standalone Frontend SPA Dockerfile (Vite build -> Nginx serving static + proxying /api)
FROM node:22-slim AS builder
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY . ./
# Public address of the site, for absolute link-preview image URLs
ARG COURTLAB_PUBLIC_URL=
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /build/dist /usr/share/nginx/html
EXPOSE 80
