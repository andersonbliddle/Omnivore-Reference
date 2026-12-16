FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server ./server
COPY shared ./shared
COPY web ./web
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DB_PATH=/config/omnivore.db LIBRARY_ROOT=/library THUMB_CACHE_DIR=/cache
EXPOSE 3000
USER 99:100
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
