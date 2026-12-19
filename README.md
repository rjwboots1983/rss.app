# rss.app

A privacy-first, local-first Google Reader analogue with RSS/Atom/JSON Feed support, non-RSS website article parsing, and a versioned **OpenAPI 3.1** backend ready for a future native **Android Kotlin** client.

## Principles
- **Local-first in DEV/TEST**: Binds strictly to `127.0.0.1` with no login required and zero end-user PII stored.
- **Privacy by design**: Strips UTM/tracking parameters, sanitizes all HTML, removes 1×1 tracking pixels, proxies article images through an SSRF-hardened HMAC-signed local proxy, and sends `Referrer-Policy: no-referrer`.
- **Clean layered architecture**: `domain/` → `parser/` → `storage/` → `services/` → `api/`, backed by `spec/openapi.yaml`.

## Quick Start (Localhost)
```bash
bun install
bun run dev
```
- Backend API: `http://127.0.0.1:3000/api/v1/health`
- Web UI: `http://127.0.0.1:5173`

## Verification
```bash
bun run verify
```
Runs formatting/linting (`biome`), strict TypeScript checking, unit & integration tests (`bun test`), and the web production build.
