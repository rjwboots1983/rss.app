import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "../../src/config.ts";
import { createAppContainer } from "../../src/container.ts";
import type {
  Folder,
  Item,
  OpmlImportResult,
  PreviewSourceResult,
  PublicSource,
  RefreshResult,
} from "../../src/domain/types.ts";

const FIXTURES = resolve(import.meta.dir, "../fixtures");
const readFixture = (name: string) => readFileSync(resolve(FIXTURES, name), "utf8");

// Tiny valid 1x1 PNG header bytes for testing image proxy
const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function createMockUpstreamContainer() {
  const rssXml = readFixture("messy-rss.xml");
  const indexHtml = readFixture("non-rss-index.html");
  const fullArticleHtml = readFixture("full-article.html");

  let rssFetchCount = 0;

  const config = loadConfig({ APP_ENV: "test" });
  const container = createAppContainer(config, {
    minHostDelayMs: 0,
    dnsLookup: async () => ["93.184.216.34"],
    fetchImpl: async (url, init) => {
      const headers = new Headers(init.headers);

      if (url === "https://eng.example.org/rss.xml") {
        rssFetchCount += 1;
        if (headers.get("if-none-match") === '"rss-v1"') {
          return new Response(null, { status: 304, headers: { etag: '"rss-v1"' } });
        }
        return new Response(rssXml, {
          status: 200,
          headers: { "content-type": "application/rss+xml", etag: '"rss-v1"' },
        });
      }

      if (url === "https://journal.example.com/" || url === "https://journal.example.com") {
        return new Response(indexHtml, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }

      if (url === "https://journal.example.com/2026/11/privacy-proxies") {
        return new Response(init.method === "HEAD" ? null : fullArticleHtml, {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": "frame-ancestors 'self'",
          },
        });
      }

      if (url === "https://eng.example.org/images/diagram.png") {
        return new Response(SAMPLE_PNG, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }

      if (url === "https://eng.example.org/images/generic-binary.png") {
        return new Response(SAMPLE_PNG, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }

      if (url === "https://eng.example.org/images/vector.svg") {
        return new Response("<svg onload='alert(1)'></svg>", {
          status: 200,
          headers: { "content-type": "image/svg+xml" },
        });
      }

      return new Response("Not found", { status: 404 });
    },
  });

  return { container, getRssFetchCount: () => rssFetchCount };
}

describe("API v1 end-to-end integration", () => {
  test("manages folders, subscribes to RSS + non-RSS sites, extracts full text, and filters items", async () => {
    const { container } = createMockUpstreamContainer();
    const { app } = container;

    // 1. Create folder + reject duplicate
    const folderRes = await app.request("/api/v1/folders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Engineering" }),
    });
    expect(folderRes.status).toBe(201);
    const folder = (await folderRes.json()) as Folder;

    const dupFolderRes = await app.request("/api/v1/folders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "engineering" }),
    });
    expect(dupFolderRes.status).toBe(409);

    // 2. Preview non-RSS site (discovers feeds AND scrapes articles)
    const previewRes = await app.request("/api/v1/sources/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://journal.example.com/" }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as PreviewSourceResult;
    expect(preview.detectedKind).toBe("html_scrape");
    expect(preview.discoveredFeeds).toHaveLength(2);
    expect(preview.previewItems).toHaveLength(2);

    // 3. Subscribe to RSS feed inside folder
    const rssSubRes = await app.request("/api/v1/sources", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: "https://eng.example.org/rss.xml",
        folderId: folder.id,
      }),
    });
    expect(rssSubRes.status).toBe(201);
    const rssSub = (await rssSubRes.json()) as { source: PublicSource; refresh: RefreshResult };
    expect(rssSub.source.kind).toBe("rss");
    expect(rssSub.source.healthStatus).toBe("healthy");
    expect(rssSub.refresh.newItems).toBe(2);

    // 4. Second refresh hits HTTP 304 Not Modified via ETag
    const refreshAgainRes = await app.request(`/api/v1/sources/${rssSub.source.id}/refresh`, {
      method: "POST",
    });
    expect(refreshAgainRes.status).toBe(200);
    const refreshAgain = (await refreshAgainRes.json()) as RefreshResult;
    expect(refreshAgain.notModified).toBe(true);
    expect(refreshAgain.newItems).toBe(0);

    // 5. Subscribe to non-RSS site as html_scrape
    const htmlSubRes = await app.request("/api/v1/sources", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: "https://journal.example.com/",
        kind: "html_scrape",
        title: "Journal Scrape",
      }),
    });
    expect(htmlSubRes.status).toBe(201);
    const htmlSub = (await htmlSubRes.json()) as { source: PublicSource; refresh: RefreshResult };
    expect(htmlSub.source.kind).toBe("html_scrape");
    expect(htmlSub.refresh.newItems).toBe(2);

    // 6. List items from scraped site & trigger Readability full-text extraction
    const htmlItemsRes = await app.request(`/api/v1/items?sourceId=${htmlSub.source.id}`);
    expect(htmlItemsRes.status).toBe(200);
    const htmlItemsPage = (await htmlItemsRes.json()) as { items: Item[]; total: number };
    expect(htmlItemsPage.total).toBe(2);

    const proxyArticle = htmlItemsPage.items.find((i) => i.url.endsWith("/privacy-proxies"));
    expect(proxyArticle).toBeDefined();
    expect(proxyArticle?.hasFullContent).toBe(false);

    const extractRes = await app.request(`/api/v1/items/${proxyArticle?.id}/extract`, {
      method: "POST",
    });
    expect(extractRes.status).toBe(200);
    const extractedItem = (await extractRes.json()) as Item;
    expect(extractedItem.hasFullContent).toBe(true);
    expect(extractedItem.author).toBe("By Jane Reporter");
    expect(extractedItem.fullContentHtml).toContain("HMAC-signed local endpoint");
    expect(extractedItem.fullContentHtml).toContain("/api/v1/media/proxy?");
    expect(extractedItem.fullContentHtml).not.toContain("<script");

    // 6b. Embed check reports publisher's CSP frame-ancestors policy
    const embedRes = await app.request(`/api/v1/items/${extractedItem.id}/embed-check`);
    expect(embedRes.status).toBe(200);
    const embedCheck = (await embedRes.json()) as { embeddable: boolean; reason: string | null };
    expect(embedCheck.embeddable).toBe(false);
    expect(embedCheck.reason).toContain("frame-ancestors 'self'");

    // 7. Star & read toggling + unreadOnly/starredOnly queries + mark-all-read
    const patchItemRes = await app.request(`/api/v1/items/${extractedItem.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isStarred: true, isRead: true }),
    });
    expect(patchItemRes.status).toBe(200);

    const starredRes = await app.request("/api/v1/items?starredOnly=true");
    const starredPage = (await starredRes.json()) as { items: Item[]; total: number };
    expect(starredPage.total).toBe(1);
    expect(starredPage.items[0]?.id).toBe(extractedItem.id);

    const markAllRes = await app.request("/api/v1/items/mark-all-read", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folderId: folder.id }),
    });
    expect(markAllRes.status).toBe(200);
    const markAllBody = (await markAllRes.json()) as { updatedCount: number };
    expect(markAllBody.updatedCount).toBe(2);

    // 8. Broken CSS selector health status detection
    const breakSelectorRes = await app.request(`/api/v1/sources/${htmlSub.source.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cssSelector: ".does-not-exist-anywhere a" }),
    });
    expect(breakSelectorRes.status).toBe(200);

    const brokenRefreshRes = await app.request(`/api/v1/sources/${htmlSub.source.id}/refresh`, {
      method: "POST",
    });
    const brokenRefresh = (await brokenRefreshRes.json()) as RefreshResult;
    expect(brokenRefresh.status).toBe("broken_selector");

    // 8b. Subscription & folder management: rename folder, reassign source, clear selector back to heuristics
    const renameFolderRes = await app.request(`/api/v1/folders/${folder.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Core Engineering" }),
    });
    expect(renameFolderRes.status).toBe(200);
    const renamedFolder = (await renameFolderRes.json()) as Folder;
    expect(renamedFolder.name).toBe("Core Engineering");

    const fixSourceRes = await app.request(`/api/v1/sources/${htmlSub.source.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Journal (Auto)",
        folderId: folder.id,
        cssSelector: "",
      }),
    });
    expect(fixSourceRes.status).toBe(200);
    const fixedSource = (await fixSourceRes.json()) as PublicSource;
    expect(fixedSource.title).toBe("Journal (Auto)");
    expect(fixedSource.folderId).toBe(folder.id);
    expect(fixedSource.cssSelector).toBeNull();

    // 9. OPML export + re-import into a fresh database
    const exportRes = await app.request("/api/v1/opml/export");
    expect(exportRes.status).toBe(200);
    const opmlXml = await exportRes.text();
    expect(opmlXml).toContain("Core Engineering");
    expect(opmlXml).toContain("https://eng.example.org/rss.xml");

    const fresh = createMockUpstreamContainer();
    const importRes = await fresh.container.app.request("/api/v1/opml/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ xml: opmlXml, fetchAfterImport: false }),
    });
    expect(importRes.status).toBe(200);
    const importSummary = (await importRes.json()) as OpmlImportResult;
    expect(importSummary.foldersCreated).toBe(1);
    expect(importSummary.sourcesCreated).toBe(2);
    expect(importSummary.sourcesSkipped).toBe(0);

    // Re-importing the exact same OPML skips duplicates cleanly
    const importAgainRes = await fresh.container.app.request("/api/v1/opml/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ xml: opmlXml }),
    });
    const importAgain = (await importAgainRes.json()) as OpmlImportResult;
    expect(importAgain.sourcesCreated).toBe(0);
    expect(importAgain.sourcesSkipped).toBe(2);

    fresh.container.close();
    container.close();
  });

  test("enforces HMAC signature, MIME allowlist (blocking SVG), and SSRF on /api/v1/media/proxy", async () => {
    const { container } = createMockUpstreamContainer();
    const { app, mediaSigner } = container;

    // Unsigned request rejected with 403
    const unsignedRes = await app.request(
      "/api/v1/media/proxy?url=https%3A%2F%2Feng.example.org%2Fimages%2Fdiagram.png&sig=bad",
    );
    expect(unsignedRes.status).toBe(403);

    // Properly signed PNG succeeds with sandbox CSP
    const pngPath = mediaSigner.buildProxyPath("https://eng.example.org/images/diagram.png");
    const pngRes = await app.request(pngPath);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get("content-type")).toBe("image/png");
    expect(pngRes.headers.get("content-security-policy")).toBe("sandbox");
    expect(pngRes.headers.get("referrer-policy")).toBe("no-referrer");

    // Properly signed PNG served with generic octet-stream is sniffed safely to image/png
    const binaryPngPath = mediaSigner.buildProxyPath(
      "https://eng.example.org/images/generic-binary.png",
    );
    const binaryPngRes = await app.request(binaryPngPath);
    expect(binaryPngRes.status).toBe(200);
    expect(binaryPngRes.headers.get("content-type")).toBe("image/png");

    // Signed SVG is blocked (MIME allowlist prevents SVG XSS)
    const svgPath = mediaSigner.buildProxyPath("https://eng.example.org/images/vector.svg");
    const svgRes = await app.request(svgPath);
    expect(svgRes.status).toBe(422);

    // Signed localhost URL is still blocked by SSRF policy
    const ssrfPath = mediaSigner.buildProxyPath("http://127.0.0.1:3000/api/v1/health");
    const ssrfRes = await app.request(ssrfPath);
    expect(ssrfRes.status).toBe(422);

    container.close();
  });

  test("returns HTTP 400 VALIDATION_ERROR on malformed JSON request bodies", async () => {
    const { container } = createMockUpstreamContainer();
    const res = await container.app.request("/api/v1/folders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not-valid-json",
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("VALIDATION_ERROR");

    container.close();
  });
});
