FROM node:20-bookworm-slim

# System libraries required by pre-baked mongod binary + local redis-server for isolated gateway tests
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libcurl4 \
    libssl3 \
    liblzma5 \
    redis-server \
    && rm -rf /var/lib/apt/lists/*

ENV MONGOMS_DOWNLOAD_DIR=/opt/mongodb-binaries
RUN mkdir -p /opt/mongodb-binaries /opt/buildgrid /work

# Pre-download & bake Linux mongod binary ONCE into a shared cached layer across all 5 sandbox images
RUN mkdir -p /tmp/mmdb \
  && npm install --prefix /tmp/mmdb --no-save mongodb-memory-server@10.1.4 \
  && node -e "const { createRequire } = require('node:module'); const req = createRequire('/tmp/mmdb/package.json'); const { MongoBinary } = req('mongodb-memory-server'); const fs = require('node:fs'); MongoBinary.getPath().then((bin) => { if (!bin) throw new Error('Failed to locate mongod binary'); console.log('Pre-baked mongod:', bin); fs.copyFileSync(bin, '/opt/mongodb-binaries/mongod'); fs.chmodSync('/opt/mongodb-binaries/mongod', 0o755); }).catch((e) => { console.error(e); process.exit(1); });" \
  && rm -rf /tmp/mmdb /opt/mongodb-binaries/mongodb-linux-* /tmp/*

ENV MONGOMS_SYSTEM_BINARY=/opt/mongodb-binaries/mongod
ENV MONGOMS_DISABLE_POSTINSTALL=1
ENV REDIS_SERVER_BIN=/usr/bin/redis-server

ARG TEMPLATE_SLUG=moviedb
ENV BUILDGRID_TEMPLATE_DIR=/template/${TEMPLATE_SLUG}
RUN mkdir -p /template/${TEMPLATE_SLUG}

# Install template dependencies (fast cached layer per template, skips redundant mongod download)
COPY templates/${TEMPLATE_SLUG}/package.json /template/${TEMPLATE_SLUG}/package.json
WORKDIR /template/${TEMPLATE_SLUG}
RUN npm install --no-audit --no-fund \
  && ln -s /tmp/.vite-temp /template/${TEMPLATE_SLUG}/node_modules/.vite-temp \
  && ln -s /tmp/.vite /template/${TEMPLATE_SLUG}/node_modules/.vite \
  && chmod -R a+rX /template/${TEMPLATE_SLUG}/node_modules

# Copy trusted repository files & harness runners
COPY templates/${TEMPLATE_SLUG} /template/${TEMPLATE_SLUG}
COPY docker/sandbox/run-eval.mjs /opt/buildgrid/run-eval.mjs
COPY docker/sandbox/preview-app.mjs /opt/buildgrid/preview-app.mjs
COPY docker/sandbox/preview-supervisor.mjs /opt/buildgrid/preview-supervisor.mjs

RUN chmod a+rX /template/${TEMPLATE_SLUG} \
  && chmod -R a+rX /opt/buildgrid /opt/mongodb-binaries \
  && find /template/${TEMPLATE_SLUG} -maxdepth 1 -mindepth 1 ! -name node_modules -exec chmod -R a+rX {} +

USER 1000:1000
WORKDIR /work
