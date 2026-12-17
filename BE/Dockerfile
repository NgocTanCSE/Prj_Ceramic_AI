# ── Backend Core Service (Express, in-memory store) ─────────
FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production \
    PORT=5000

# Dependency layer — cached while package-lock.json is unchanged.
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Application sources only (node_modules/dist/.env never enter the image).
COPY server.js catalog.js ./
COPY data ./data

# Run as the unprivileged node user shipped with the base image.
RUN chown -R node:node /app
USER node

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:5000/api/health || exit 1

CMD ["node", "server.js"]
