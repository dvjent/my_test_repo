FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY browser.js ./
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/client.js ./
COPY --chmod=644 index.html server.js package.json ./
USER node
EXPOSE 3000 40000/tcp 40000/udp
CMD ["node","server.js"]
