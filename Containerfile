# --- build the browser client ---
FROM docker.io/library/node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build

# --- runtime: no npm dependencies needed, Node runs the TypeScript directly ---
FROM docker.io/library/node:24-slim
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    CLIENT_DIR=/app/dist/client \
    EXERCISES_FILE=/app/data/exercises.json \
    TRANSLATIONS_FILE=/app/data/translations-sv.json
WORKDIR /app
COPY package.json LICENSE ./
COPY src/server ./src/server
COPY src/shared ./src/shared
COPY data/exercises.json ./data/exercises.json
COPY data/translations-sv.json ./data/translations-sv.json
COPY --from=build /app/dist/client ./dist/client
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/meta').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server/index.ts"]
