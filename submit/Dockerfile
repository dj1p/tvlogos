FROM node:22-alpine
RUN apk add --no-cache git openssh-client
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.mjs admin.html known_hosts ./
USER node
ENV DATA_DIR=/data PORT=8080
EXPOSE 8080
CMD ["node", "server.mjs"]
