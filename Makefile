# The panel (frontend/, a Next.js static export) is embedded in the binary from
# internal/web/dist. Only that directory's placeholder index.html is committed:
# `make ui` replaces it with the real export, `make clean` puts it back.

FRONTEND := frontend
DIST     := internal/web/dist
PLACEHOLDER := <!doctype html><html><head><meta charset="utf-8"><title>mtls</title></head><body><p>The panel was not built into this binary. Build it with <code>make</code> (see README).</p></body></html>

.PHONY: all ui build test clean

all: build

ui:
	cd $(FRONTEND) && npm ci --no-audit --no-fund && npm run build
	rm -rf $(DIST)
	mkdir -p $(DIST)
	cp -R $(FRONTEND)/out/. $(DIST)/

build: ui
	go build -o bin/mtls ./cmd/mtls

test:
	go test ./...
	cd caddy && go test ./...

clean:
	rm -rf bin $(FRONTEND)/out $(FRONTEND)/.next $(DIST)
	mkdir -p $(DIST)
	printf '%s\n' '$(PLACEHOLDER)' > $(DIST)/index.html
