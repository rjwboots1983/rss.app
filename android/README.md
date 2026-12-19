# Native Android Kotlin Client Blueprint

This directory is reserved for the future native **Android (Kotlin + Jetpack Compose)** client for `rss.app`.

Because the backend is strictly **API-first** and specified in [`../spec/openapi.yaml`](../spec/openapi.yaml), the Android client does not duplicate RSS/Atom/HTML/Readability parsing logic when connected to the backend, and shares the exact same domain contract.

---

## 1. Recommended Android Stack
- **UI**: Jetpack Compose + Material 3 (navigation rail on tablets / drawer on phones, lazy article list, clean Reader screen)
- **Networking**: Ktor Client (or Retrofit 2 + OkHttp) with `kotlinx.serialization`
- **Local Offline Cache**: Room (mirroring `folders`, `sources`, `items` with zero user PII tables)
- **Image Loading**: Coil configured against the backend's `/api/v1/media/proxy` endpoint (never fetching publisher image URLs directly)

---

## 2. Generating Kotlin Models & Client from OpenAPI 3.1

Once JDK 17+ and Gradle / `openapi-generator-cli` are installed, generate strongly typed Kotlin models directly from `spec/openapi.yaml`:

```bash
openapi-generator-cli generate \
  -i ../spec/openapi.yaml \
  -g kotlin \
  -o ./core/network/generated \
  --additional-properties=library=jvm-ktor,serializationLibrary=kotlinx_serialization,packageName=app.rss.network
```

---

## 3. Connecting to the Localhost Backend in DEV Mode

In `DEV` mode, the backend enforces strict `127.0.0.1` binding so anonymous local data is never exposed on the LAN.

- **Physical Android device over USB (Recommended)**:
  ```bash
  adb reverse tcp:3000 tcp:3000
  ```
  Then point the Android debug build at `http://127.0.0.1:3000`.
- **Android Emulator**:
  Use `adb reverse tcp:3000 tcp:3000` (so `http://127.0.0.1:3000` works identically without relaxing localhost binding).

---

## 4. Privacy & Security Invariants for Android
1. **Zero PII**: Do not request `READ_CONTACTS`, account emails, advertising IDs, or telemetry permissions.
2. **Proxied Media Only**: Render sanitized `contentHtml` / `fullContentHtml` without executing JavaScript (`javaScriptEnabled = false` if using WebView, or native Compose styled blocks) and resolve relative `/api/v1/media/proxy?...` URLs against the configured backend base URL.
3. **Auth Seam**: When a future remote/self-hosted deployment enables authentication, add an `Authorization` interceptor at the Ktor/OkHttp client boundary without changing screen or repository code.
