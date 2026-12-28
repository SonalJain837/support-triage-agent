FROM node:22-alpine AS build
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /srv
ENV NODE_ENV=production DATABASE_PATH=/data/support.db
RUN mkdir /data && chown node /data
COPY --from=build /srv/package.json ./
COPY --from=build /srv/node_modules ./node_modules
COPY --from=build /srv/dist ./dist
USER node
VOLUME /data
EXPOSE 8000
CMD ["node", "dist/index.js"]
