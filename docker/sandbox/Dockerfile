FROM node:20-bookworm-slim

# System libraries required by pre-baked mongod binary
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libcurl4 \
    libssl3 \
    liblzma5 \
    && rm -rf /var/lib/apt/lists/*

ENV MONGOMS_DOWNLOAD_DIR=/opt/mongodb-binaries
RUN mkdir -p /opt/mongodb-binaries /opt/buildgrid /template/moviedb /work

# Install template dependencies once into base image (no internet needed at runtime)
COPY templates/moviedb/package.json /template/moviedb/package.json
WORKDIR /template/moviedb
RUN npm install

# Pre-download mongod binary and expose deterministic binary path
RUN node -e "import('mongodb-memory-server').then(async ({ MongoBinary }) => { \
    const bin = await MongoBinary.getPath(); \
    console.log('Pre-baked mongod:', bin); \
    const fs = await import('node:fs'); \
    if (!bin) throw new Error('Failed to locate mongod binary'); \
    fs.copyFileSync(bin, '/opt/mongodb-binaries/mongod'); \
    fs.chmodSync('/opt/mongodb-binaries/mongod', 0o755); \
  })" && rm -rf /opt/mongodb-binaries/mongodb-linux-* /tmp/*

ENV MONGOMS_SYSTEM_BINARY=/opt/mongodb-binaries/mongod

# Copy trusted repository files & harness runners
COPY templates/moviedb /template/moviedb
COPY docker/sandbox/run-eval.mjs /opt/buildgrid/run-eval.mjs
COPY docker/sandbox/preview-app.mjs /opt/buildgrid/preview-app.mjs
COPY docker/sandbox/preview-supervisor.mjs /opt/buildgrid/preview-supervisor.mjs

RUN chmod -R a+rX /template/moviedb /opt/buildgrid /opt/mongodb-binaries

USER 1000:1000
WORKDIR /work
