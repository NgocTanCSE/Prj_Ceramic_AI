# ── Stage 1: Build ──────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./

# npm ci → reproducible installs from package-lock.json
RUN npm ci

COPY . .

# Vite bakes VITE_* into the bundle at build time. The FE build context is ./FE,
# so vite.config.js `envDir: '../'` cannot reach the repo-root .env → pass the
# values in as build args (docker-compose supplies them from .env).
ARG VITE_API_BASE_URL=http://localhost:5000
ARG VITE_AI_API_BASE_URL=http://localhost:8000
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_AI_API_BASE_URL=$VITE_AI_API_BASE_URL \
    NODE_ENV=production

# Build the production bundle
RUN npm run build

# ── Stage 2: Serve (nginx multi-stage) ──────────────────────
FROM nginx:alpine AS runner

# Install wget for healthchecks
RUN apk add --no-cache wget

# Copy custom nginx config (with pid in /tmp for non-root)
COPY nginx.conf /etc/nginx/nginx.conf

# Copy built assets from builder stage
COPY --from=builder /app/dist /usr/share/nginx/html

# Ensure /run and /var/cache exist with correct ownership
RUN mkdir -p /run /var/cache/nginx /var/log/nginx && \
    chown -R nginx:nginx /usr/share/nginx/html /var/cache/nginx /var/log/nginx /run

# Run as the default nginx user (UID 101) from the base image
USER nginx

EXPOSE 3000

CMD ["nginx", "-g", "daemon off;"]
