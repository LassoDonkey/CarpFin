# CarpFin web app: build with esbuild, serve with nginx.
FROM node:20-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG BASSFIN_CONFIG=
RUN BASSFIN_CONFIG=$BASSFIN_CONFIG node build.mjs dist

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 80
