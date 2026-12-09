# OpenHaat server: website, store-check API, MCP tools, UCP catalog endpoint, demo store.
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY --from=build /app /app
EXPOSE 8787
USER node
CMD ["node", "packages/server/dist/main.js"]
