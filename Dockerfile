FROM golang:1.27.5-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e AS build
WORKDIR /app/server
COPY server/go.mod server/go.sum ./
RUN go mod download && go mod verify
COPY scripts/preview-assets.go /app/scripts/
RUN CGO_ENABLED=0 go build -trimpath -o /preview /app/scripts/preview-assets.go

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS web
WORKDIR /app
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --ignore-scripts --no-fund --no-audit
COPY web/ ./web/
COPY Brand/XCN/ ./Brand/XCN/
COPY shared/ ./shared/
COPY scripts/pack-assets.mjs scripts/compress-assets.mjs ./scripts/
COPY --from=build /preview /usr/local/bin/preview
ENV VITE_XCN_VERSION=1.6.0 VITE_XCN_BUILD=160
RUN mkdir -p web/public \
 && cp Brand/XCN/Web/* Brand/XCN/SVG/*.svg shared/THIRD-PARTY.txt shared/wallpapers/wall-*.jpg web/public/ \
 && node scripts/pack-assets.mjs copy web/public \
 && preview web/public/*-[0-9]*.png web/public/wall-*.jpg \
 && (cd web && npm run build) \
 && node scripts/compress-assets.mjs web/dist/assets

FROM build AS server
COPY server/*.go ./
COPY --from=web /app/web/dist/ ./site/
RUN CGO_ENABLED=1 go test -tags sqlite_omit_load_extension ./... \
 && CGO_ENABLED=1 go build -tags sqlite_omit_load_extension -buildvcs=false -trimpath -ldflags="-s -w" -o /xcn .

FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c
RUN apt-get update && apt-get install -y --no-install-recommends util-linux libvips-tools ca-certificates \
 && rm -rf /var/lib/apt/lists/* && mkdir -p /data
COPY --from=server /xcn /usr/local/bin/xcn
COPY scripts/host-entry.sh /usr/local/bin/host-entry
ENV XCN_DATA=/data/xcn-hosted XCN_LISTEN=0.0.0.0 GOMEMLIMIT=240MiB GOMAXPROCS=2 VIPS_CONCURRENCY=1
EXPOSE 8080
ENTRYPOINT ["/bin/sh","/usr/local/bin/host-entry"]
