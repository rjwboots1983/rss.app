export type AppEnv = "dev" | "test" | "prod";

export type SourceKind = "rss" | "atom" | "json_feed" | "html_scrape";

export type SourceHealthStatus = "pending" | "healthy" | "degraded" | "broken_selector" | "error";

export interface Folder {
  id: string;
  name: string;
  unreadCount: number;
  sourceCount: number;
  createdAt: string;
}

export interface Source {
  id: string;
  title: string;
  url: string;
  siteUrl: string | null;
  kind: SourceKind;
  folderId: string | null;
  cssSelector: string | null;
  etag: string | null;
  lastModified: string | null;
  healthStatus: SourceHealthStatus;
  consecutiveFailures: number;
  lastError: string | null;
  lastFetchedAt: string | null;
  unreadCount: number;
  createdAt: string;
}

export interface PublicSource {
  id: string;
  title: string;
  url: string;
  siteUrl: string | null;
  kind: SourceKind;
  folderId: string | null;
  cssSelector: string | null;
  healthStatus: SourceHealthStatus;
  consecutiveFailures: number;
  lastError: string | null;
  lastFetchedAt: string | null;
  unreadCount: number;
  createdAt: string;
}

export interface Item {
  id: string;
  sourceId: string;
  sourceTitle: string;
  folderId: string | null;
  guid: string;
  title: string;
  url: string;
  author: string | null;
  summary: string | null;
  contentHtml: string | null;
  fullContentHtml: string | null;
  hasFullContent: boolean;
  isRead: boolean;
  isStarred: boolean;
  publishedAt: string | null;
  fetchedAt: string;
}

export interface LibrarySummary {
  totalItems: number;
  unreadItems: number;
  starredItems: number;
  sourceCount: number;
}

export interface DiscoveredFeed {
  title: string;
  url: string;
  kind: SourceKind;
}

export interface PreviewArticle {
  title: string;
  url: string;
  summary: string | null;
  publishedAt: string | null;
}

export interface PreviewSourceResult {
  inputUrl: string;
  resolvedUrl: string;
  detectedKind: SourceKind;
  suggestedTitle: string;
  siteUrl: string | null;
  suggestedCssSelector: string | null;
  discoveredFeeds: DiscoveredFeed[];
  previewItems: PreviewArticle[];
}

export interface RefreshResult {
  sourceId: string;
  status: SourceHealthStatus;
  newItems: number;
  updatedItems: number;
  notModified: boolean;
  error: string | null;
}

export interface EmbedCheckResult {
  url: string;
  finalUrl: string;
  embeddable: boolean;
  reason: string | null;
}

export interface OpmlImportResult {
  foldersCreated: number;
  sourcesCreated: number;
  sourcesSkipped: number;
  errors: string[];
}

export function toPublicSource(source: Source): PublicSource {
  return {
    id: source.id,
    title: source.title,
    url: source.url,
    siteUrl: source.siteUrl,
    kind: source.kind,
    folderId: source.folderId,
    cssSelector: source.cssSelector,
    healthStatus: source.healthStatus,
    consecutiveFailures: source.consecutiveFailures,
    lastError: source.lastError,
    lastFetchedAt: source.lastFetchedAt,
    unreadCount: source.unreadCount,
    createdAt: source.createdAt,
  };
}
