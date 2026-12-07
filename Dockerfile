# C2, C3: Container image for 24-hour remote server deployment (Node 24, zero external dependencies).
FROM node:24-alpine

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY AGENTS.md ./

ENV NODE_ENV=production
ENV PORT=3880
ENV HOST=0.0.0.0
ENV REMOTE_DEPLOYED=1

EXPOSE 3880
VOLUME ["/app/data"]

CMD ["node", "src/server.js"]
