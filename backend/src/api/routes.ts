import type { Context, Hono } from "hono";
import { z } from "zod";
import { NotFoundError, ValidationError } from "../domain/errors.ts";
import { type Item, toPublicSource } from "../domain/types.ts";
import type { FeedService } from "../services/feed-service.ts";
import type { MediaProxyService } from "../services/media-proxy-service.ts";
import type { MediaUrlSigner } from "../services/media-signer.ts";
import type {
  FolderRepository,
  ItemRepository,
  SourceRepository,
} from "../storage/repositories.ts";

export interface RouteServices {
  folders: FolderRepository;
  sources: SourceRepository;
  items: ItemRepository;
  feedService: FeedService;
  mediaProxy: MediaProxyService;
  mediaSigner: MediaUrlSigner;
}

const folderBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
});

const sourceKindSchema = z.enum(["rss", "atom", "json_feed", "html_scrape"]);

const previewSourceSchema = z.object({
  url: z.string().trim().min(1),
  cssSelector: z.string().trim().max(300).nullable().optional(),
  preferHtmlScrape: z.boolean().optional(),
});

const createSourceSchema = z.object({
  url: z.string().trim().min(1),
  title: z.string().trim().min(1).max(200).nullable().optional(),
  folderId: z.string().trim().min(1).nullable().optional(),
  kind: sourceKindSchema.nullable().optional(),
  cssSelector: z.string().trim().max(300).nullable().optional(),
});

const updateSourceSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  folderId: z.string().trim().min(1).nullable().optional(),
  cssSelector: z.string().trim().max(300).nullable().optional(),
});

const updateItemStateSchema = z.object({
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
});

const markAllReadSchema = z
  .object({
    folderId: z.string().trim().min(1).nullable().optional(),
    sourceId: z.string().trim().min(1).nullable().optional(),
  })
  .optional();

const opmlImportSchema = z.object({
  xml: z.string().min(1),
  fetchAfterImport: z.boolean().optional(),
});

async function parseJsonBody<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
  return schema.parse(raw);
}

async function parseOptionalJsonBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T,
): Promise<z.infer<T>> {
  const text = await c.req.text();
  if (!text.trim()) {
    return schema.parse(undefined);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
  return schema.parse(raw);
}

function parseBooleanParam(raw: string | undefined): boolean {
  return raw === "true" || raw === "1";
}

function parseIntParam(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) {
    return fallback;
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, n));
}

export function registerApiRoutes(app: Hono, services: RouteServices): void {
  // ---- Folders ----
  app.get("/api/v1/folders", (c) => {
    return c.json({ folders: services.folders.list() });
  });

  app.post("/api/v1/folders", async (c) => {
    const body = await parseJsonBody(c, folderBodySchema);
    const created = services.folders.create(body.name);
    return c.json(created, 201);
  });

  app.patch("/api/v1/folders/:folderId", async (c) => {
    const body = await parseJsonBody(c, folderBodySchema);
    const updated = services.folders.update(c.req.param("folderId"), body.name);
    return c.json(updated);
  });

  app.delete("/api/v1/folders/:folderId", (c) => {
    services.folders.delete(c.req.param("folderId"));
    return c.body(null, 204);
  });

  // ---- Sources ----
  app.post("/api/v1/sources/preview", async (c) => {
    const body = await parseJsonBody(c, previewSourceSchema);
    const result = await services.feedService.previewSource({
      url: body.url,
      ...(body.cssSelector !== undefined ? { cssSelector: body.cssSelector } : {}),
      ...(body.preferHtmlScrape !== undefined ? { preferHtmlScrape: body.preferHtmlScrape } : {}),
    });
    return c.json(result);
  });

  app.post("/api/v1/sources/refresh-all", async (c) => {
    const results = await services.feedService.refreshAllSources();
    return c.json({ results });
  });

  app.get("/api/v1/sources", (c) => {
    const sources = services.sources.list().map(toPublicSource);
    const summary = services.sources.getLibrarySummary();
    return c.json({ sources, summary });
  });

  app.post("/api/v1/sources", async (c) => {
    const body = await parseJsonBody(c, createSourceSchema);
    const created = await services.feedService.subscribeSource({
      url: body.url,
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.folderId !== undefined ? { folderId: body.folderId } : {}),
      ...(body.kind !== undefined ? { kind: body.kind } : {}),
      ...(body.cssSelector !== undefined ? { cssSelector: body.cssSelector } : {}),
    });
    return c.json(
      {
        source: toPublicSource(created.source),
        refresh: created.refresh,
      },
      201,
    );
  });

  app.patch("/api/v1/sources/:sourceId", async (c) => {
    const body = await parseJsonBody(c, updateSourceSchema);
    const updated = services.feedService.updateSource(c.req.param("sourceId"), {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.folderId !== undefined ? { folderId: body.folderId } : {}),
      ...(body.cssSelector !== undefined ? { cssSelector: body.cssSelector } : {}),
    });
    return c.json(toPublicSource(updated));
  });

  app.delete("/api/v1/sources/:sourceId", (c) => {
    services.sources.delete(c.req.param("sourceId"));
    return c.body(null, 204);
  });

  app.post("/api/v1/sources/:sourceId/refresh", async (c) => {
    const result = await services.feedService.refreshSource(c.req.param("sourceId"));
    return c.json(result);
  });

  // ---- Items ----
  app.post("/api/v1/items/mark-all-read", async (c) => {
    const body = await parseOptionalJsonBody(c, markAllReadSchema);
    const updatedCount = services.items.markAllRead({
      folderId: body?.folderId ?? null,
      sourceId: body?.sourceId ?? null,
    });
    return c.json({ updatedCount });
  });

  const presentItem = (item: Item): Item => ({
    ...item,
    contentHtml: services.mediaSigner.resignHtmlProxyUrls(item.contentHtml),
    fullContentHtml: services.mediaSigner.resignHtmlProxyUrls(item.fullContentHtml),
  });

  app.get("/api/v1/items", (c) => {
    const folderId = c.req.query("folderId")?.trim() || undefined;
    const sourceId = c.req.query("sourceId")?.trim() || undefined;
    const unreadOnly = parseBooleanParam(c.req.query("unreadOnly"));
    const starredOnly = parseBooleanParam(c.req.query("starredOnly"));
    const limit = parseIntParam(c.req.query("limit"), 50, 1, 200);
    const offset = parseIntParam(c.req.query("offset"), 0, 0, 100_000);

    const page = services.items.list({
      ...(folderId ? { folderId } : {}),
      ...(sourceId ? { sourceId } : {}),
      unreadOnly,
      starredOnly,
      limit,
      offset,
    });
    return c.json({
      ...page,
      items: page.items.map(presentItem),
    });
  });

  app.get("/api/v1/items/:itemId", (c) => {
    const item = services.items.findById(c.req.param("itemId"));
    if (!item) {
      throw new NotFoundError("Item", c.req.param("itemId"));
    }
    return c.json(presentItem(item));
  });

  app.patch("/api/v1/items/:itemId", async (c) => {
    const body = await parseJsonBody(c, updateItemStateSchema);
    const updated = services.items.updateState(c.req.param("itemId"), {
      ...(body.isRead !== undefined ? { isRead: body.isRead } : {}),
      ...(body.isStarred !== undefined ? { isStarred: body.isStarred } : {}),
    });
    return c.json(presentItem(updated));
  });

  app.post("/api/v1/items/:itemId/extract", async (c) => {
    const enriched = await services.feedService.extractItemFullText(c.req.param("itemId"));
    return c.json(presentItem(enriched));
  });

  app.get("/api/v1/items/:itemId/embed-check", async (c) => {
    const result = await services.feedService.checkItemEmbeddable(c.req.param("itemId"));
    return c.json(result);
  });

  // ---- OPML ----
  app.get("/api/v1/opml/export", (c) => {
    const xml = services.feedService.exportOpmlXml();
    c.header("Content-Type", "text/x-opml; charset=utf-8");
    c.header("Content-Disposition", 'attachment; filename="rss-app-subscriptions.opml"');
    return c.body(xml, 200);
  });

  app.post("/api/v1/opml/import", async (c) => {
    const body = await parseJsonBody(c, opmlImportSchema);
    const result = await services.feedService.importOpmlXml(
      body.xml,
      body.fetchAfterImport ?? false,
    );
    return c.json(result);
  });

  // ---- Privacy Media Proxy ----
  app.get("/api/v1/media/proxy", async (c) => {
    const url = c.req.query("url") ?? "";
    const sig = c.req.query("sig") ?? "";
    const image = await services.mediaProxy.fetchSignedImage(url, sig);

    return new Response(new Uint8Array(image.bytes), {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        "Cache-Control": "private, max-age=3600",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  });
}
