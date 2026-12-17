# Build and run the stock issuer from the repository root:
#   docker build -f app/Dockerfile -t example-state-issuer .
FROM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/issuer/package.json packages/issuer/
COPY app/package.json app/
COPY examples/embed/package.json examples/embed/
RUN npm ci --no-audit --no-fund
COPY packages/issuer packages/issuer
COPY app app
RUN npm run build --workspace @diddaemon/issuer && npm run build --workspace example-state-issuer

FROM node:24-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATA_DIR=/data
WORKDIR /app
COPY --from=build /src/node_modules node_modules
COPY --from=build /src/packages/issuer packages/issuer
COPY --from=build /src/app app
WORKDIR /app/app
USER node
EXPOSE 8080
CMD ["node", "server.ts"]
