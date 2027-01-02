FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Match the Ubuntu x64 kernel 6 target independently of the CI runner kernel.
RUN npm ci --ignore-scripts --no-audit --no-fund
ADD --checksum=sha256:1f172ba7777fb1ddd9664e627362a2f0761c09bb2892b2394d62189455892469 https://github.com/versatica/mediasoup/releases/download/3.40.0/mediasoup-worker-3.40.0-linux-x64-kernel6.tgz /tmp/worker.tgz
RUN mkdir -p node_modules/mediasoup/worker/out/Release && tar xzf /tmp/worker.tgz -C node_modules/mediasoup/worker/out/Release
COPY topic-import.js trends.js routing.js sampling.js quality.js splash.js snapshot.js contacts.js claim.js inbox.js browser.js devices.js country-picker.js topics.js ./
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-trixie-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/client.js /app/topic-import.bundle.js ./
COPY --chmod=644 favicon.svg snapshot-privacy.js age.js theme.js upgrade.js analytics.js engagement.js privacy.html index.html trends.js matching.js guest.js accounts.js friends.js direct.js server.js translation.js recovery.js country.js user-country.mmdb turn.js turn-health.js topics.js moderation.js admin.html admin.js package.json ./
RUN mkdir /data && chown node:node /data
ENV MODERATION_DB=/data/moderation.sqlite
USER node
EXPOSE 3000 40000/tcp 40000/udp
CMD ["node","server.js"]
