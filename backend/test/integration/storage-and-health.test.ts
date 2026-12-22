import { describe, expect, test } from "bun:test";
import { createApp } from "../../src/api/app.ts";
import { loadConfig } from "../../src/config.ts";
import { openDatabase, runMigrations } from "../../src/storage/database.ts";
import {
  FolderRepository,
  ItemRepository,
  SourceRepository,
} from "../../src/storage/repositories.ts";

describe("Storage & Health Foundation", () => {
  test("migrations are idempotent and contain zero PII tables", () => {
    const db = openDatabase(":memory:");
    // Running migrations a second time must be a safe no-op
    runMigrations(db);

    const tables = db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);

    expect(tables).toContain("folders");
    expect(tables).toContain("sources");
    expect(tables).toContain("items");
    expect(tables).not.toContain("users");
    expect(tables).not.toContain("accounts");
    expect(tables).not.toContain("sessions");
    db.close();
  });

  test("repositories support folders, sources, items, unread counts, and mark-all-read", () => {
    const db = openDatabase(":memory:");
    const folders = new FolderRepository(db);
    const sources = new SourceRepository(db);
    const items = new ItemRepository(db);

    const tech = folders.create("Tech");
    const src = sources.create({
      title: "Example Engineering",
      url: "https://example.com/feed.xml",
      siteUrl: "https://example.com",
      kind: "rss",
      folderId: tech.id,
      cssSelector: null,
    });

    const upsert = items.upsertMany([
      {
        sourceId: src.id,
        guid: "g1",
        title: "First Post",
        url: "https://example.com/1",
        author: null,
        summary: "Summary 1",
        contentHtml: "<p>Hello</p>",
        publishedAt: "2026-01-01T10:00:00.000Z",
      },
      {
        sourceId: src.id,
        guid: "g2",
        title: "Second Post",
        url: "https://example.com/2",
        author: "Editorial",
        summary: "Summary 2",
        contentHtml: "<p>World</p>",
        publishedAt: "2026-01-02T10:00:00.000Z",
      },
    ]);
    expect(upsert).toEqual({ newItems: 2, updatedItems: 0 });

    const listedFolders = folders.list();
    expect(listedFolders[0]?.unreadCount).toBe(2);
    expect(listedFolders[0]?.sourceCount).toBe(1);

    const page = items.list({ folderId: tech.id, unreadOnly: true, limit: 10, offset: 0 });
    expect(page.total).toBe(2);
    const firstItem = page.items[0];
    expect(firstItem?.title).toBe("Second Post");

    if (firstItem) {
      items.updateState(firstItem.id, { isRead: true, isStarred: true });
    }
    expect(sources.getLibrarySummary()).toEqual({
      totalItems: 2,
      unreadItems: 1,
      starredItems: 1,
      sourceCount: 1,
    });

    const marked = items.markAllRead({ folderId: tech.id });
    expect(marked).toBe(1);
    expect(sources.getLibrarySummary().unreadItems).toBe(0);
    db.close();
  });

  test("GET /api/v1/health enforces local-anonymous mode and privacy headers", async () => {
    const config = loadConfig({ APP_ENV: "test", HOST: "0.0.0.0", ENABLE_POLLER: "true" });
    // Even if HOST=0.0.0.0 and ENABLE_POLLER=true are passed in test mode, config enforces safety
    expect(config.host).toBe("127.0.0.1");
    expect(config.enablePoller).toBe(false);
    expect(config.dbPath).toBe(":memory:");

    const app = createApp({ config });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      status: "ok",
      env: "test",
      authMode: "local-anonymous",
      pollingEnabled: false,
      version: "1.0.0",
    });
  });

  test("allows RFC 1918 Class A/B/C clients and blocks public clients with HTTP 403", async () => {
    const devConfig = loadConfig({ APP_ENV: "dev" });
    expect(devConfig.host).toBe("0.0.0.0");

    // Rejects binding to a public IP by falling back to loopback
    const unsafeHostConfig = loadConfig({ APP_ENV: "dev", HOST: "8.8.8.8" });
    expect(unsafeHostConfig.host).toBe("127.0.0.1");

    // Allows binding to a specific RFC 1918 Class C address
    const lanHostConfig = loadConfig({ APP_ENV: "dev", HOST: "192.168.1.50" });
    expect(lanHostConfig.host).toBe("192.168.1.50");

    const app = createApp({ config: devConfig });

    for (const allowedIp of ["127.0.0.1", "10.0.0.12", "172.20.4.8", "192.168.1.42", "::1"]) {
      const res = await app.fetch(
        new Request("http://192.168.1.50:3000/api/v1/health", {
          headers: { origin: `http://${allowedIp === "::1" ? "[::1]" : allowedIp}:5173` },
        }),
        { clientIp: allowedIp },
      );
      expect(res.status).toBe(200);
    }

    for (const blockedIp of ["8.8.8.8", "172.32.0.1", "100.64.0.1", "203.0.113.9"]) {
      const res = await app.fetch(
        new Request("http://192.168.1.50:3000/api/v1/health", {
          headers: { "x-forwarded-for": "127.0.0.1" },
        }),
        { clientIp: blockedIp },
      );
      expect(res.status).toBe(403);
      const errBody = (await res.json()) as { code: string };
      expect(errBody.code).toBe("FORBIDDEN");
    }

    // In DEV mode, missing clientIp fails closed
    const missingIpRes = await app.fetch(new Request("http://192.168.1.50:3000/api/v1/health"));
    expect(missingIpRes.status).toBe(403);
  });
});
