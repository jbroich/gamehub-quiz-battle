# The build only produces plain JavaScript, so it runs once on the machine that
# builds, without emulating the other architecture.
FROM --platform=$BUILDPLATFORM node:24-alpine AS client
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json vite.config.ts ./
COPY src src
RUN npm run build

# The server has no dependencies, and Node.js runs TypeScript directly.
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY questions questions
COPY src/server src/server
COPY src/shared src/shared
COPY --from=client /app/dist dist
USER 1000
EXPOSE 8080
CMD ["node", "src/server/main.ts"]
