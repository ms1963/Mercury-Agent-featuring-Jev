# Mercury — self-hosted agentic AI platform
# The base image can be swapped for a mirror of the same official image, e.g.
#   docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:22-slim .
ARG NODE_IMAGE=node:22-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
RUN npm ci && npm run build && npm prune --omit=dev

FROM ${NODE_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends python3 git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
COPY locales ./locales
COPY docs ./docs
COPY skills ./skills
COPY workflows ./workflows
COPY personalities ./personalities
COPY tools ./tools
COPY plugins ./plugins
ENV NODE_ENV=production MERCURY_HOME=/data
# v5.14.0 runs shell/execute_code in a Docker container by default and refuses without a daemon.
# Inside this image Mercury is already containerised and has no Docker daemon, so the container
# itself is the isolation boundary: run those tools in-process. Override with -e, for example
# MERCURY__tools__terminal__backend=docker when you mount a Docker socket.
ENV MERCURY__tools__terminal__backend=local MERCURY__tools__executeCode__backend=host
# /data is written at runtime as the non-root `node` user, so it must own it.
RUN mkdir -p /data && chown -R node:node /data
VOLUME /data
EXPOSE 3000
USER node
CMD ["node", "packages/cli/dist/bin.js", "serve", "--host", "0.0.0.0", "--port", "3000"]
