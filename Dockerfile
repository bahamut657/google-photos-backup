# Image of the LAN server: the browser of Playwright 1.35.1 (newer versions are refused by the Google login),
# with the Node version required by the project taken from the official image.
FROM node:22-bookworm-slim AS node

FROM mcr.microsoft.com/playwright:v1.35.1-jammy

# Node 22 replaces the older Node of the Playwright image (/usr/local/bin comes first in PATH)
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# perl runs exiftool, xvfb gives the visible browser of the Google login a display.
# The Node 18 repository of the base image is gone: it would make apt-get update fail.
RUN rm -f /etc/apt/sources.list.d/nodesource.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends perl xvfb \
  && rm -rf /var/lib/apt/lists/*

# the container runs as the user of the host: X cannot create its socket folder by itself
RUN mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix

WORKDIR /app

# the browser is already in the image
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY tsconfig.json ./
COPY src ./src
COPY test ./test
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 755 /usr/local/bin/entrypoint.sh

ENV DISPLAY=:99
# the data folder, a volume of the host
ENV DATA_DIR=/data
# the port is published by compose, on the loopback of the host only
ENV LISTEN_ADDRESS=0.0.0.0
ENTRYPOINT ["entrypoint.sh"]
CMD ["node", "--import", "tsx", "src/server/index.ts"]
