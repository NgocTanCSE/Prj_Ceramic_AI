# Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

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
