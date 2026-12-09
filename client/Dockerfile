# syntax=docker/dockerfile:1
#
# ============================ UNVERIFIED ============================
# Never built - Docker is not installed on the machine this was written
# on. See docs/unverified.md.
# =====================================================================

# ===================================================================== #
# Wayline web client
#
# Builds the Vite bundle, then serves the static output from nginx. The
# build toolchain does not ship: the runtime image is nginx plus a folder
# of files, which is both far smaller and has far less attack surface than
# a Node process serving static assets.
#
# NOTE ON HOSTING. For most deployments you do not want this image at all -
# put the `dist` folder on Vercel, Netlify or Cloudflare Pages and get a
# CDN for free. This exists for docker-compose, for air-gapped or
# on-premise installs, and for buyers whose procurement requires the whole
# product to run in their own cluster.
# ===================================================================== #

FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Vite inlines anything prefixed VITE_ into the bundle AT BUILD TIME, so
# these are baked in and public. Nothing secret may ever be passed here -
# that is why the map tile key lives behind the server's tile proxy
# instead of being handed to the browser.
ARG VITE_API_BASE=""
ENV VITE_API_BASE=$VITE_API_BASE

RUN npm run build


# --------------------------------------------------------------------- #
FROM nginx:1.27-alpine AS runtime

# nginx's default config serves index.html only at /, which 404s every
# client-side route on a hard refresh. This one has the SPA fallback and
# the cache headers.
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
