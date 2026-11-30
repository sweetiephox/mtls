# The panel (frontend/, a Next.js static export) is embedded in the binary from
# internal/web/dist. Only dist/.keep is committed; without an export the binary
# serves a "panel not built" page.

FRONTEND := frontend
DIST     := internal/web/dist

.PHONY: all ui build test clean

all: build

ui:
	cd $(FRONTEND) && npm ci --no-audit --no-fund && npm run build
	find $(DIST) -mindepth 1 ! -name .keep -exec rm -rf {} +
	cp -R $(FRONTEND)/out/. $(DIST)/

# The release version, from the nearest v* tag ("v0.3.0", or "v0.3.0-2-gabc123" past it).
VERSION ?= $(shell git describe --tags --match 'v[0-9]*' --dirty 2>/dev/null || echo dev)

build: ui
	go build -ldflags "-X main.version=$(VERSION)" -o bin/mtls ./cmd/mtls

test:
	go test ./...
	cd caddy && go test ./...

clean:
	rm -rf bin $(FRONTEND)/out $(FRONTEND)/.next
	find $(DIST) -mindepth 1 ! -name .keep -exec rm -rf {} +
