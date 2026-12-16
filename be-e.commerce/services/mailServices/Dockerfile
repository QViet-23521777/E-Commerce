# Stages:
#   dev     - nodemon + ts-node, used by docker-compose.yml (target: dev)
#   runtime - compiled JS, production dependencies only (the default target)

FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS dev
ENV NODE_ENV=development
ENV PORT=3002
COPY tsconfig.json ./
COPY src ./src
EXPOSE 3002
CMD ["npm", "run", "start:watch"]

FROM deps AS build
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3002
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
# mail.module.ts loads templates from src/mail/templates at runtime.
COPY --from=build --chown=node:node /app/src/mail/templates ./src/mail/templates
USER node
EXPOSE 3002
CMD ["node", "dist/main.js"]
