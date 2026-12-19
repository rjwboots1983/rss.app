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
  - Strictly binds to `127.0.0.1` in `DEV`/`TEST`.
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
- Backend API: `http://127.0.0.1:3000/api/v1/health`
- Web UI: `http://127.0.0.1:5173`

To enable opt-in background polling in local development:
```bash
ENABLE_POLLER=true bun run dev:backend
```

## Quality Gates
```bash
bun run verify
```
Runs Biome formatting/lint checks, strict TypeScript typechecking (`backend` + `web`), offline unit & integration test suites (`bun test`), and the Vite production build.
