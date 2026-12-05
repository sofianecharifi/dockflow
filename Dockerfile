FROM node:24-alpine AS deps
WORKDIR /app/backend
# Toolchain only used if a native module (bcrypt, better-sqlite3) has no prebuilt binary.
RUN apk add --no-cache python3 make g++
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/backend/node_modules ./backend/node_modules
COPY backend/package.json backend/app.js ./backend/
COPY backend/src ./backend/src
COPY frontend ./frontend
# Last, so a new commit only rebuilds this layer. Empty outside CI builds.
ARG DOCKFLOW_COMMIT=""
ARG DOCKFLOW_BUILT_AT=""
ENV DOCKFLOW_COMMIT=$DOCKFLOW_COMMIT DOCKFLOW_BUILT_AT=$DOCKFLOW_BUILT_AT

WORKDIR /app/backend
EXPOSE 3000
CMD ["node", "app.js"]
