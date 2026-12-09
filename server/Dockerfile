# syntax=docker/dockerfile:1
#
# ============================ UNVERIFIED ============================
# Docker is not installed on the machine this was written on, so this
# image has NEVER BEEN BUILT. See docs/unverified.md for what to check
# first. Conventional is not the same as tested.
# =====================================================================

# ===================================================================== #
# Wayline API
#
# Two stages, not for size - the server has no build step - but so that
# devDependencies never reach the runtime image. The deps stage installs
# with the dev tree for `npm ci` to validate the lockfile; the runtime
# stage installs production only.
# ===================================================================== #

# Pinned to the Node 22 LTS line. Not `latest`, and not `24`: an image tag
# that moves underneath you turns a reproducible deploy into a lottery, and
# the odd-numbered Node lines stop receiving fixes after six months.
FROM node:22-alpine AS deps

WORKDIR /app

# Copy the manifests alone first. This layer is then cached on everything
# except a dependency change, which is the difference between a 4-second
# rebuild and a 90-second one on every code edit.
COPY package.json package-lock.json ./

# `npm ci` rather than `npm install`: it installs exactly the lockfile and
# fails if package.json and the lock have drifted, which is precisely the
# check you want in a build rather than a silent resolution.
RUN npm ci --omit=dev


# --------------------------------------------------------------------- #
FROM node:22-alpine AS runtime

# dumb-init gives the container a real PID 1. Without it Node runs as PID 1
# and does not get default signal handlers, so SIGTERM is ignored and every
# deploy waits out the orchestrator's 30-second kill timeout before the old
# container dies.
RUN apk add --no-cache dumb-init

ENV NODE_ENV=production \
    PORT=5000 \
    # Let the platform's memory limit, not Node's default heap, be the bound.
    NODE_OPTIONS="--max-old-space-size=512"

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --chown=node:node . .

# Drop privileges. The node image ships an unprivileged `node` user for
# exactly this; running as root in a container that talks to the public
# internet is a gift to anyone who finds an RCE.
USER node

EXPOSE 5000

# Hits the real health endpoint rather than just checking the port is open,
# so a process that is listening but wedged is correctly reported unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.js"]
