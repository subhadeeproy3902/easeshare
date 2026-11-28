FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:22-alpine
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8740 NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY server.js package.json ./
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 8740
VOLUME ["/app/data"]
CMD ["node", "server.js"]
