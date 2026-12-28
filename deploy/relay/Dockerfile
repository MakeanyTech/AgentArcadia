FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY cli ./cli
COPY src ./src
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4918
ENTRYPOINT ["node", "cli/agent-arcadia.js", "relay", "--host", "0.0.0.0", "--data", "/data"]
