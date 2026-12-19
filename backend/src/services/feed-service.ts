import { NotFoundError } from "../domain/errors.ts";
import type {
  Item,
  OpmlImportResult,
  PreviewSourceResult,
  RefreshResult,
  Source,
  SourceKind,
} from "../domain/types.ts";
import { computeStableGuid, normalizeExternalUrl } from "../domain/url.ts";
import { parseFeedOrThrow, tryParseFeed } from "../parser/feed-parser.ts";
import { discoverFeedsFromHtml } from "../parser/html-discovery.ts";
import { scrapeHtmlIndexPage } from "../parser/html-scraper.ts";
import { exportOpml, parseOpml } from "../parser/opml.ts";
import { extractReadableArticle } from "../parser/readability.ts";
import type {
  FolderRepository,
  ItemRepository,
  SourceRepository,
  UpsertItemInput,
} from "../storage/repositories.ts";
import type { MediaUrlSigner } from "./media-signer.ts";
import type { PoliteFetcher } from "./polite-fetcher.ts";

export interface PreviewSourceInput {
  url: string;
  cssSelector?: string | null;
  preferHtmlScrape?: boolean;
}

export interface SubscribeSourceInput {
  url: string;
  title?: string | null;
  folderId?: string | null;
  kind?: SourceKind | null;
  cssSelector?: string | null;
}

export class FeedService {
  constructor(
    private readonly folders: FolderRepository,
    private readonly sources: SourceRepository,
    private readonly items: ItemRepository,
    private readonly fetcher: PoliteFetcher,
    private readonly mediaSigner: MediaUrlSigner,
  ) {}

  async previewSource(input: PreviewSourceInput): Promise<PreviewSourceResult> {
    const normalizedInputUrl = normalizeExternalUrl(input.url);
    const fetched = await this.fetcher.fetchText(normalizedInputUrl);
    const resolvedUrl = normalizeExternalUrl(fetched.finalUrl);

    if (!input.preferHtmlScrape) {
      const parsedFeed = tryParseFeed(fetched.text, {
        feedUrl: resolvedUrl,
        rewriteImageUrl: this.mediaSigner.buildProxyPath,
      });

      if (parsedFeed) {
        return {
          inputUrl: normalizedInputUrl,
          resolvedUrl,
          detectedKind: parsedFeed.kind,
          suggestedTitle: parsedFeed.title,
          siteUrl: parsedFeed.siteUrl,
          suggestedCssSelector: null,
          discoveredFeeds: [{ title: parsedFeed.title, url: resolvedUrl, kind: parsedFeed.kind }],
          previewItems: parsedFeed.items.slice(0, 10).map((item) => ({
            title: item.title,
            url: item.url,
            summary: item.summary,
            publishedAt: item.publishedAt,
          })),
        };
      }
    }

    const discovery = discoverFeedsFromHtml(fetched.text, resolvedUrl);
    const scraped = scrapeHtmlIndexPage(fetched.text, resolvedUrl, input.cssSelector);

    return {
      inputUrl: normalizedInputUrl,
      resolvedUrl,
      detectedKind: "html_scrape",
      suggestedTitle: discovery.pageTitle || scraped.title,
      siteUrl: scraped.siteUrl,
      suggestedCssSelector: scraped.usedSelector,
      discoveredFeeds: discovery.discoveredFeeds,
      previewItems: scraped.items.slice(0, 10),
    };
  }

  async subscribeSource(input: SubscribeSourceInput): Promise<{
    source: Source;
    refresh: RefreshResult;
  }> {
    const normalizedUrl = normalizeExternalUrl(input.url);

    if (input.folderId) {
      const folder = this.folders.findById(input.folderId);
      if (!folder) {
        throw new NotFoundError("Folder", input.folderId);
      }
    }

    let kind = input.kind ?? null;
    let title = input.title?.trim() || null;
    let siteUrl: string | null = null;
    let cssSelector = input.cssSelector?.trim() || null;

    if (!kind || !title) {
      const preview = await this.previewSource({
        url: normalizedUrl,
        cssSelector,
        preferHtmlScrape: kind === "html_scrape",
      });
      kind = kind ?? preview.detectedKind;
      title = title ?? preview.suggestedTitle;
      siteUrl = preview.siteUrl;
      if (kind === "html_scrape" && !cssSelector) {
        cssSelector = preview.suggestedCssSelector;
      }
    }

    const created = this.sources.create({
      title,
      url: normalizedUrl,
      siteUrl,
      kind,
      folderId: input.folderId ?? null,
      cssSelector,
    });

    const refresh = await this.refreshSource(created.id);
    const refreshedSource = this.sources.findById(created.id) ?? created;
    return { source: refreshedSource, refresh };
  }

  async refreshSource(sourceId: string): Promise<RefreshResult> {
    const source = this.sources.findById(sourceId);
    if (!source) {
      throw new NotFoundError("Source", sourceId);
    }

    const now = new Date().toISOString();

    try {
      const fetched = await this.fetcher.fetchText(source.url, {
        etag: source.etag,
        lastModified: source.lastModified,
      });

      if (fetched.notModified) {
        this.sources.updateFetchMeta(source.id, {
          etag: fetched.etag,
          lastModified: fetched.lastModified,
          healthStatus: "healthy",
          consecutiveFailures: 0,
          lastError: null,
          lastFetchedAt: now,
        });
        return {
          sourceId: source.id,
          status: "healthy",
          newItems: 0,
          updatedItems: 0,
          notModified: true,
          error: null,
        };
      }

      const finalUrl = normalizeExternalUrl(fetched.finalUrl);

      if (source.kind === "html_scrape") {
        const scraped = scrapeHtmlIndexPage(fetched.text, finalUrl, source.cssSelector);

        if (scraped.items.length === 0) {
          const failures = source.consecutiveFailures + 1;
          const message = source.cssSelector
            ? `CSS selector '${source.cssSelector}' matched 0 articles`
            : "No candidate articles detected on page";
          this.sources.updateFetchMeta(source.id, {
            etag: fetched.etag,
            lastModified: fetched.lastModified,
            healthStatus: "broken_selector",
            consecutiveFailures: failures,
            lastError: message,
            lastFetchedAt: now,
            siteUrl: scraped.siteUrl,
          });
          return {
            sourceId: source.id,
            status: "broken_selector",
            newItems: 0,
            updatedItems: 0,
            notModified: false,
            error: message,
          };
        }

        const upserts: UpsertItemInput[] = scraped.items.map((article) => ({
          sourceId: source.id,
          guid: computeStableGuid(source.id, null, article.url),
          title: article.title,
          url: article.url,
          author: null,
          summary: article.summary,
          contentHtml: null,
          publishedAt: article.publishedAt,
        }));

        const { newItems, updatedItems } = this.items.upsertMany(upserts);
        this.sources.updateFetchMeta(source.id, {
          etag: fetched.etag,
          lastModified: fetched.lastModified,
          healthStatus: "healthy",
          consecutiveFailures: 0,
          lastError: null,
          lastFetchedAt: now,
          siteUrl: scraped.siteUrl,
        });

        return {
          sourceId: source.id,
          status: "healthy",
          newItems,
          updatedItems,
          notModified: false,
          error: null,
        };
      }

      const parsed = parseFeedOrThrow(fetched.text, {
        feedUrl: finalUrl,
        rewriteImageUrl: this.mediaSigner.buildProxyPath,
      });

      const upserts: UpsertItemInput[] = parsed.items.map((entry) => ({
        sourceId: source.id,
        guid: computeStableGuid(source.id, entry.rawGuid, entry.url),
        title: entry.title,
        url: entry.url,
        author: entry.author,
        summary: entry.summary,
        contentHtml: entry.contentHtml,
        publishedAt: entry.publishedAt,
      }));

      const { newItems, updatedItems } = this.items.upsertMany(upserts);
      this.sources.updateFetchMeta(source.id, {
        etag: fetched.etag,
        lastModified: fetched.lastModified,
        healthStatus: "healthy",
        consecutiveFailures: 0,
        lastError: null,
        lastFetchedAt: now,
        siteUrl: parsed.siteUrl,
      });

      return {
        sourceId: source.id,
        status: "healthy",
        newItems,
        updatedItems,
        notModified: false,
        error: null,
      };
    } catch (err) {
      const failures = source.consecutiveFailures + 1;
      const healthStatus = failures >= 3 ? "error" : "degraded";
      const message = err instanceof Error ? err.message : String(err);

      this.sources.updateFetchMeta(source.id, {
        healthStatus,
        consecutiveFailures: failures,
        lastError: message,
        lastFetchedAt: now,
      });

      return {
        sourceId: source.id,
        status: healthStatus,
        newItems: 0,
        updatedItems: 0,
        notModified: false,
        error: message,
      };
    }
  }

  async refreshAllSources(): Promise<RefreshResult[]> {
    const all = this.sources.list();
    const results: RefreshResult[] = [];
    for (const source of all) {
      const res = await this.refreshSource(source.id);
      results.push(res);
    }
    return results;
  }

  async extractItemFullText(itemId: string): Promise<Item> {
    const item = this.items.findById(itemId);
    if (!item) {
      throw new NotFoundError("Item", itemId);
    }

    const fetched = await this.fetcher.fetchText(item.url, {
      accept: "text/html, application/xhtml+xml;q=0.9, */*;q=0.5",
    });

    const extracted = extractReadableArticle(fetched.text, {
      articleUrl: normalizeExternalUrl(fetched.finalUrl),
      rewriteImageUrl: this.mediaSigner.buildProxyPath,
    });

    return this.items.saveFullContent(item.id, extracted.contentHtml);
  }

  exportOpmlXml(): string {
    return exportOpml(this.folders.list(), this.sources.list());
  }

  async importOpmlXml(xml: string, fetchAfterImport = false): Promise<OpmlImportResult> {
    const entries = parseOpml(xml);
    let foldersCreated = 0;
    let sourcesCreated = 0;
    let sourcesSkipped = 0;
    const errors: string[] = [];
    const createdIds: string[] = [];

    for (const entry of entries) {
      try {
        let folderId: string | null = null;
        if (entry.folderName) {
          const existingFolder = this.folders.findByName(entry.folderName);
          if (existingFolder) {
            folderId = existingFolder.id;
          } else {
            const createdFolder = this.folders.create(entry.folderName);
            foldersCreated += 1;
            folderId = createdFolder.id;
          }
        }

        if (this.sources.findByUrl(entry.url)) {
          sourcesSkipped += 1;
          continue;
        }

        const created = this.sources.create({
          title: entry.title,
          url: entry.url,
          siteUrl: entry.siteUrl,
          kind: entry.kind ?? "rss",
          folderId,
          cssSelector: entry.cssSelector,
        });
        sourcesCreated += 1;
        createdIds.push(created.id);
      } catch (err) {
        errors.push(`${entry.url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (fetchAfterImport) {
      for (const sourceId of createdIds) {
        await this.refreshSource(sourceId);
      }
    }

    return {
      foldersCreated,
      sourcesCreated,
      sourcesSkipped,
      errors,
    };
  }
}
