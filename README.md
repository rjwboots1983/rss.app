# rss.app

A privacy-first, local-first analogue of Google Reader built as a localhost web application with RSS/Atom/JSON Feed support, non-RSS website article parsing, and a versioned **OpenAPI 3.1** backend ready for a future native **Android Kotlin** client.

## Key Capabilities
- **Classic Google Reader workflow**: Folders/tags with unread counts, All Items, Unread-only filter, Starred items, Mark all read, OPML 2.0 import/export, and keyboard triage (`j`/`k` move, `m` read/unread, `s` star, `o` open original, `r` refresh).
- **RSS, Atom, JSON Feed & Non-RSS Sites**:
  - Auto-discovers RSS/Atom/JSON feeds from any website URL.
  - Parses non-RSS index pages into feeds via structural heuristics or an editable CSS selector with live preview before subscribing.
  - Extracts clean full-text articles on demand via `@mozilla/readability`.
  - Tracks per-feed health (`healthy`, `degraded`, `broken_selector`, `error`) and respects `ETag` / `Last-Modified` conditional GET.
- **Privacy & Security by Design**:
  - Zero end-user PII tables, accounts, or telemetry in `DEV`/`TEST` local mode.
  - Strictly restricted to local network access: serves only loopback (`127.0.0.0/8`, `::1`) and RFC 1918 IPv4 Class A (`10.0.0.0/8`), Class B (`172.16.0.0/12`), and Class C (`192.168.0.0/16`) clients (compatible with private LANs and Twingate VPN Connectors), rejecting all public/non-local clients with `403 Forbidden`.
  - Fail-closed allowlist HTML sanitizer strips scripts, iframes, SVGs, forms, inline styles, `srcset` leaks, and 1×1 tracking pixels; strips UTM/tracker query parameters.
  - HMAC-signed, raster-only `/api/v1/media/proxy` prevents publishers from tracking article opens.
  - SSRF protection validates hostnames, DNS resolutions, and every HTTP redirect hop against private/loopback/link-local/metadata IP ranges.

## Repository Layout
- `spec/openapi.yaml` — Source-of-truth OpenAPI 3.1 REST API contract
- `backend/` — Layered TypeScript server (`Bun` + `Hono` + `bun:sqlite`): `domain/`, `parser/`, `storage/`, `services/`, `api/`
- `web/` — Lightweight Vite + React + TypeScript reader UI (`localhost:5173`)
- `android/` — Future native Kotlin / Jetpack Compose client roadmap & OpenAPI codegen blueprint

## Running Locally
```bash
bun install
bun run dev
```
- Backend API: `http://127.0.0.1:3000/api/v1/health` (also reachable on your RFC 1918 LAN / Twingate IP on port `3000`)
- Web UI: `http://127.0.0.1:5173` (also reachable on your RFC 1918 LAN / Twingate IP on port `5173`)

> Access is enforced at both the backend (`Bun.serve` peer IP) and frontend (`Vite` socket peer IP): only loopback and IPv4 Class A/B/C private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) are allowed. Set `HOST=127.0.0.1` to bind loopback-only.

To enable opt-in background polling in local development:
```bash
ENABLE_POLLER=true bun run dev:backend
```

## Quality Gates
```bash
bun run verify
```
Runs Biome formatting/lint checks, strict TypeScript typechecking (`backend` + `web`), offline unit & integration test suites (`bun test`), and the Vite production build.
