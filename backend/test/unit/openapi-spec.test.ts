import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

describe("OpenAPI 3.1 specification", () => {
  test("parses cleanly and declares core v1 API endpoints and schemas", () => {
    const specPath = resolve(import.meta.dir, "../../../spec/openapi.yaml");
    const raw = readFileSync(specPath, "utf8");
    const doc = parse(raw) as {
      openapi?: string;
      paths?: Record<string, unknown>;
      components?: { schemas?: Record<string, unknown> };
    };

    expect(doc.openapi).toBe("3.1.0");
    expect(doc.paths).toBeDefined();

    const expectedPaths = [
      "/api/v1/health",
      "/api/v1/folders",
      "/api/v1/folders/{folderId}",
      "/api/v1/sources/preview",
      "/api/v1/sources",
      "/api/v1/sources/{sourceId}",
      "/api/v1/sources/{sourceId}/refresh",
      "/api/v1/sources/refresh-all",
      "/api/v1/items",
      "/api/v1/items/{itemId}",
      "/api/v1/items/{itemId}/extract",
      "/api/v1/items/{itemId}/embed-check",
      "/api/v1/items/mark-all-read",
      "/api/v1/opml/export",
      "/api/v1/opml/import",
      "/api/v1/media/proxy",
    ];

    for (const path of expectedPaths) {
      expect(doc.paths?.[path]).toBeDefined();
    }

    expect(doc.components?.schemas?.Source).toBeDefined();
    expect(doc.components?.schemas?.Item).toBeDefined();
    expect(doc.components?.schemas?.Folder).toBeDefined();
  });
});
