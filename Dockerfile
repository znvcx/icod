# ICOD en conteneur : la base SQLite et le secret de chiffrement vivent dans deux volumes, /data et /secret.
FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3400 \
    DATA_DIR=/data \
    SECRET_FILE=/secret/key \
    TRUST_PROXY=uniquelocal

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
RUN mkdir -p /data /secret && chown node:node /data /secret

USER node
VOLUME ["/data", "/secret"]
EXPOSE 3400

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e 'fetch(`http://127.0.0.1:${process.env.PORT || 3400}/api/about`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'

CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
