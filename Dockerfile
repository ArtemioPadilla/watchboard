# syntax=docker/dockerfile:1.7
#
# Watchboard self-host image.
#
# Stage 1 builds the static site exactly as CI does (`npm run build` runs
# generate-api, copy-cesium, astro build, pagefind and csp-hashes). Stage 2
# is nginx serving `dist/` with the same headers `public/_headers` declares,
# generated into nginx syntax by scripts/headers-to-nginx.ts so there is one
# statement of the policy, not two.
#
# The data in the image is the data at build time. Watchboard's trackers are
# updated by GitHub Actions committing JSON; a self-hosted copy refreshes by
# rebuilding (or by mounting your own `dist/`). See docs/self-hosting.md.

# --platform=$BUILDPLATFORM: the site is static, so the build stage runs once,
# natively on the builder, and only the nginx stage below is built per target
# architecture. Without it the whole Astro build ran a second time under QEMU
# for linux/arm64, which alone exceeded the job's time budget.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
ENV CI=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PUPPETEER_SKIP_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build \
 && npx tsx scripts/headers-to-nginx.ts public/_headers docker/headers.conf \
 && test -f dist/index.html \
 && test -f dist/api/v1/trackers.json \
 && du -sh dist

# Pinned by digest (security audit round 3, N8): the tag used to be
# 1.27-alpine, last built in April 2025 and published daily for twenty months
# with whatever was fixed in nginx and Alpine since. This is nginx's stable
# branch (the `stable-alpine` tag on 2026-12-20); the digest is the multi-arch
# index, so amd64 and arm64 both resolve. Dependabot's `docker` ecosystem
# (.github/dependabot.yml) moves the version and the digest together.
FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS runtime
LABEL org.opencontainers.image.title="Watchboard" \
      org.opencontainers.image.description="Multi-topic intelligence dashboards: 100+ AI-curated trackers with maps and a 3D globe" \
      org.opencontainers.image.source="https://github.com/ArtemioPadilla/watchboard" \
      org.opencontainers.image.licenses="MIT"
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/docker/headers.conf /etc/nginx/conf.d/headers.conf
# nginx:alpine already ships the unprivileged `nginx` user (uid/gid 101);
# listen on 8080 so the process never needs root and the image runs on
# Kubernetes/Podman with restricted security contexts.
#
# Ownership is set by COPY --chown, never by a later `RUN chown -R` over
# dist/: a chown in its own layer rewrites every file it touches, so the
# ~3.3 GB site was stored twice (an 8.9 GB image, 2.5 GB compressed on GHCR).
# The RUN below only touches the small directories nginx writes to.
COPY --chown=nginx:nginx --from=build /app/dist /usr/share/nginx/html
RUN chown -R nginx:nginx /var/cache/nginx /var/log/nginx /etc/nginx/conf.d \
 && touch /run/nginx.pid && chown nginx:nginx /run/nginx.pid
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
CMD ["nginx", "-g", "daemon off;"]
