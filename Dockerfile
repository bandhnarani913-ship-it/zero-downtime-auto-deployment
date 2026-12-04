FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
ARG APP_VERSION=1.0.0
ARG BROKEN=none
ENV PORT=3000 APP_VERSION=$APP_VERSION BROKEN=$BROKEN
EXPOSE 3000
USER node
CMD ["node", "server.js"]
