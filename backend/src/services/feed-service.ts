import { NotFoundError } from "../domain/errors.ts";
import { evaluateFrameEmbeddingPolicy } from "../domain/framing.ts";
import type {
  EmbedCheckResult,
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
  UpdateSourceInput,
  UpsertItemInput,
} from "../storage/repositories.ts";
import type { MediaUrlSigner } from "./media-signer.ts";
import type { FetchResult, PoliteFetcher } from "./polite-fetcher.ts";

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

type TextFetchResult = Omit<FetchResult, "body"> & { text: string };

const MAX_PREVIEW_ITEMS = 10;
const ERROR_FAILURE_THRESHOLD = 3;

export class FeedService {
  constructor(
    private readonly folders: FolderRepository,
    private readonly sources: SourceRepository,
    private readonly items: ItemRepository,
    private readonly fetcher: PoliteFetcher,
    private readonly mediaSigner: MediaUrlSigner,
  ) {}

  private assertFolderExists(folderId: string | null | undefined): void {
    if (!folderId) {
      return;
    }
    if (!this.folders.findById(folderId)) {
      throw new NotFoundError("Folder", folderId);
    }
  }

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
          previewItems: parsedFeed.items.slice(0, MAX_PREVIEW_ITEMS).map((item) => ({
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
      previewItems: scraped.items.slice(0, MAX_PREVIEW_ITEMS),
    };
  }

  async subscribeSource(input: SubscribeSourceInput): Promise<{
    source: Source;
    refresh: RefreshResult;
  }> {
    const normalizedUrl = normalizeExternalUrl(input.url);
    this.assertFolderExists(input.folderId);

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

  updateSource(sourceId: string, patch: UpdateSourceInput): Source {
    this.assertFolderExists(patch.folderId);
    const normalizedPatch: UpdateSourceInput = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.folderId !== undefined ? { folderId: patch.folderId } : {}),
      ...(patch.cssSelector !== undefined
        ? { cssSelector: patch.cssSelector ? patch.cssSelector : null }
        : {}),
    };
    return this.sources.update(sourceId, normalizedPatch);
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
        return this.recordRefreshSuccess(source.id, fetched, now, {
          newItems: 0,
          updatedItems: 0,
          notModified: true,
        });
      }

      const finalUrl = normalizeExternalUrl(fetched.finalUrl);
      if (source.kind === "html_scrape") {
        return this.refreshHtmlScrapeSource(source, fetched, finalUrl, now);
      }
      return this.refreshSyndicationSource(source, fetched, finalUrl, now);
    } catch (err) {
      return this.recordRefreshFailure(source, err, now);
    }
  }

  private refreshHtmlScrapeSource(
    source: Source,
    fetched: TextFetchResult,
    finalUrl: string,
    now: string,
  ): RefreshResult {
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

    const counts = this.items.upsertMany(upserts);
    return this.recordRefreshSuccess(source.id, fetched, now, {
      ...counts,
      notModified: false,
      siteUrl: scraped.siteUrl,
    });
  }

  private refreshSyndicationSource(
    source: Source,
    fetched: TextFetchResult,
    finalUrl: string,
    now: string,
  ): RefreshResult {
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

    const counts = this.items.upsertMany(upserts);
    return this.recordRefreshSuccess(source.id, fetched, now, {
      ...counts,
      notModified: false,
      siteUrl: parsed.siteUrl,
    });
  }

  private recordRefreshSuccess(
    sourceId: string,
    fetched: TextFetchResult,
    now: string,
    summary: {
      newItems: number;
      updatedItems: number;
      notModified: boolean;
      siteUrl?: string | null;
    },
  ): RefreshResult {
    this.sources.updateFetchMeta(sourceId, {
      etag: fetched.etag,
      lastModified: fetched.lastModified,
      healthStatus: "healthy",
      consecutiveFailures: 0,
      lastError: null,
      lastFetchedAt: now,
      ...(summary.siteUrl !== undefined ? { siteUrl: summary.siteUrl } : {}),
    });

    return {
      sourceId,
      status: "healthy",
      newItems: summary.newItems,
      updatedItems: summary.updatedItems,
      notModified: summary.notModified,
      error: null,
    };
  }

  private recordRefreshFailure(source: Source, err: unknown, now: string): RefreshResult {
    const failures = source.consecutiveFailures + 1;
    const healthStatus = failures >= ERROR_FAILURE_THRESHOLD ? "error" : "degraded";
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

  async refreshAllSources(): Promise<RefreshResult[]> {
    const all = this.sources.list();
    const results: RefreshResult[] = [];
    for (const source of all) {
      results.push(await this.refreshSource(source.id));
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

    return this.items.saveFullContent(item.id, extracted.contentHtml, extracted.byline);
  }

  async checkItemEmbeddable(itemId: string): Promise<EmbedCheckResult> {
    const item = this.items.findById(itemId);
    if (!item) {
      throw new NotFoundError("Item", itemId);
    }

    const probe = await this.fetcher.fetchHeaders(item.url, {
      accept: "text/html, application/xhtml+xml;q=0.9, */*;q=0.5",
      timeoutMs: 8_000,
    });

    const policy = evaluateFrameEmbeddingPolicy(probe.headers);
    return {
      url: item.url,
      finalUrl: normalizeExternalUrl(probe.finalUrl),
      embeddable: policy.embeddable,
      reason: policy.reason,
    };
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
