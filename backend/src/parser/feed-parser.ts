import { XMLParser } from "fast-xml-parser";
import { ParseError } from "../domain/errors.ts";
import type { SourceKind } from "../domain/types.ts";
import { tryNormalizeExternalUrl } from "../domain/url.ts";
import { htmlToPlainSummary, sanitizeArticleHtml } from "./sanitizer.ts";

export interface ParsedFeedItem {
  rawGuid: string | null;
  title: string;
  url: string;
  author: string | null;
  summary: string | null;
  contentHtml: string | null;
  publishedAt: string | null;
}

export interface ParsedFeed {
  kind: Exclude<SourceKind, "html_scrape">;
  title: string;
  siteUrl: string | null;
  items: ParsedFeedItem[];
}

export interface ParseFeedOptions {
  feedUrl: string;
  rewriteImageUrl?: (absoluteImageUrl: string) => string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
  allowBooleanAttributes: true,
});

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function extractText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record["#text"] === "string") {
      const trimmed = record["#text"].trim();
      return trimmed ? trimmed : null;
    }
    if (typeof record.name === "string") {
      const trimmed = record.name.trim();
      return trimmed ? trimmed : null;
    }
  }
  return null;
}

function parseIsoDate(raw: unknown): string | null {
  const str = extractText(raw);
  if (!str) {
    return null;
  }
  const timestamp = Date.parse(str);
  if (Number.isNaN(timestamp)) {
    return null;
  }
  return new Date(timestamp).toISOString();
}

function pickAtomLink(links: unknown, baseUrl: string): string | null {
  const candidates = asArray(links);
  let fallback: string | null = null;
  for (const link of candidates) {
    if (typeof link === "string") {
      const norm = tryNormalizeExternalUrl(link, baseUrl);
      if (norm) {
        return norm;
      }
      continue;
    }
    if (link && typeof link === "object") {
      const record = link as Record<string, unknown>;
      const href = typeof record["@_href"] === "string" ? record["@_href"] : null;
      const rel = typeof record["@_rel"] === "string" ? record["@_rel"].toLowerCase() : "alternate";
      if (!href) {
        continue;
      }
      const norm = tryNormalizeExternalUrl(href, baseUrl);
      if (!norm) {
        continue;
      }
      if (rel === "alternate") {
        return norm;
      }
      if (!fallback && rel !== "self" && rel !== "hub") {
        fallback = norm;
      }
    }
  }
  return fallback;
}

function parseJsonFeed(rawText: string, options: ParseFeedOptions): ParsedFeed | null {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith("{")) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") {
    return null;
  }

  const doc = parsed as Record<string, unknown>;
  const version = typeof doc.version === "string" ? doc.version : "";
  if (!version.includes("jsonfeed.org") && !Array.isArray(doc.items)) {
    return null;
  }

  const title = extractText(doc.title) ?? new URL(options.feedUrl).hostname;
  const siteUrl =
    typeof doc.home_page_url === "string"
      ? tryNormalizeExternalUrl(doc.home_page_url, options.feedUrl)
      : null;

  const rawItems = Array.isArray(doc.items) ? doc.items : [];
  const items: ParsedFeedItem[] = [];

  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== "object") {
      continue;
    }
    const item = rawItem as Record<string, unknown>;
    const rawUrl =
      extractText(item.url) ?? extractText(item.external_url) ?? extractText(item.id) ?? null;
    const url = rawUrl ? tryNormalizeExternalUrl(rawUrl, siteUrl ?? options.feedUrl) : null;
    if (!url) {
      continue;
    }

    const rawContentHtml = extractText(item.content_html) ?? extractText(item.content_text);
    const contentHtml = rawContentHtml
      ? sanitizeArticleHtml(rawContentHtml, {
          baseUrl: url,
          ...(options.rewriteImageUrl ? { rewriteImageUrl: options.rewriteImageUrl } : {}),
        })
      : null;

    const rawSummary = extractText(item.summary);
    const summary = rawSummary
      ? htmlToPlainSummary(rawSummary)
      : contentHtml
        ? htmlToPlainSummary(contentHtml)
        : null;

    let author: string | null = null;
    if (Array.isArray(item.authors) && item.authors.length > 0) {
      author = extractText(item.authors[0]);
    } else if (item.author) {
      author = extractText(item.author);
    }

    items.push({
      rawGuid: extractText(item.id),
      title: extractText(item.title) ?? summary?.slice(0, 80) ?? url,
      url,
      author,
      summary,
      contentHtml,
      publishedAt: parseIsoDate(item.date_published ?? item.date_modified),
    });
  }

  return {
    kind: "json_feed",
    title,
    siteUrl,
    items,
  };
}

function parseRssChannel(
  channel: Record<string, unknown>,
  rdfItems: unknown[] | null,
  options: ParseFeedOptions,
): ParsedFeed {
  const title = extractText(channel.title) ?? new URL(options.feedUrl).hostname;
  const rawSiteLink = extractText(channel.link);
  const siteUrl = rawSiteLink ? tryNormalizeExternalUrl(rawSiteLink, options.feedUrl) : null;
  const baseForLinks = siteUrl ?? options.feedUrl;

  const rawItems = rdfItems ?? asArray(channel.item);
  const items: ParsedFeedItem[] = [];

  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const item = entry as Record<string, unknown>;
    const rawGuid = extractText(item.guid) ?? extractText(item["@_rdf:about"]);
    const rawLink = extractText(item.link) ?? pickAtomLink(item["atom:link"], baseForLinks);
    const candidateUrl = rawLink ?? rawGuid;
    const url = candidateUrl ? tryNormalizeExternalUrl(candidateUrl, baseForLinks) : null;
    if (!url) {
      continue;
    }

    const rawEncoded = extractText(item["content:encoded"]);
    const rawDescription = extractText(item.description);
    const chosenHtml = rawEncoded ?? rawDescription;

    const contentHtml = chosenHtml
      ? sanitizeArticleHtml(chosenHtml, {
          baseUrl: url,
          ...(options.rewriteImageUrl ? { rewriteImageUrl: options.rewriteImageUrl } : {}),
        })
      : null;

    const summary = rawDescription
      ? htmlToPlainSummary(rawDescription)
      : contentHtml
        ? htmlToPlainSummary(contentHtml)
        : null;

    const author = extractText(item["dc:creator"]) ?? extractText(item.author);
    const publishedAt = parseIsoDate(item.pubDate ?? item["dc:date"] ?? item.published);
    const rawTitle = extractText(item.title);
    const itemTitle = rawTitle ? htmlToPlainSummary(rawTitle, 200) : url;

    items.push({
      rawGuid,
      title: itemTitle,
      url,
      author,
      summary,
      contentHtml,
      publishedAt,
    });
  }

  return {
    kind: "rss",
    title,
    siteUrl,
    items,
  };
}

function parseAtomFeed(feed: Record<string, unknown>, options: ParseFeedOptions): ParsedFeed {
  const title = extractText(feed.title) ?? new URL(options.feedUrl).hostname;
  const siteUrl = pickAtomLink(feed.link, options.feedUrl);
  const baseForLinks = siteUrl ?? options.feedUrl;

  const rawEntries = asArray(feed.entry);
  const items: ParsedFeedItem[] = [];

  for (const rawEntry of rawEntries) {
    if (!rawEntry || typeof rawEntry !== "object") {
      continue;
    }
    const entry = rawEntry as Record<string, unknown>;
    const rawGuid = extractText(entry.id);
    const url =
      pickAtomLink(entry.link, baseForLinks) ??
      (rawGuid ? tryNormalizeExternalUrl(rawGuid, baseForLinks) : null);
    if (!url) {
      continue;
    }

    const rawContent = extractText(entry.content);
    const rawSummary = extractText(entry.summary);
    const chosenHtml = rawContent ?? rawSummary;

    const contentHtml = chosenHtml
      ? sanitizeArticleHtml(chosenHtml, {
          baseUrl: url,
          ...(options.rewriteImageUrl ? { rewriteImageUrl: options.rewriteImageUrl } : {}),
        })
      : null;

    const summary = rawSummary
      ? htmlToPlainSummary(rawSummary)
      : contentHtml
        ? htmlToPlainSummary(contentHtml)
        : null;

    const author = extractText(entry.author);
    const publishedAt = parseIsoDate(entry.published ?? entry.updated);
    const rawTitle = extractText(entry.title);
    const itemTitle = rawTitle ? htmlToPlainSummary(rawTitle, 200) : url;

    items.push({
      rawGuid,
      title: itemTitle,
      url,
      author,
      summary,
      contentHtml,
      publishedAt,
    });
  }

  return {
    kind: "atom",
    title,
    siteUrl,
    items,
  };
}

/**
 * Attempts to parse an RSS 2.0, RSS 1.0/RDF, Atom 1.0, or JSON Feed document.
 * Returns null if the input is not a recognized feed (e.g., regular HTML page).
 */
export function tryParseFeed(rawText: string, options: ParseFeedOptions): ParsedFeed | null {
  const jsonFeed = parseJsonFeed(rawText, options);
  if (jsonFeed) {
    return jsonFeed;
  }

  const trimmed = rawText.trim();
  if (!trimmed.startsWith("<")) {
    return null;
  }

  // Fast reject HTML pages before running XML parser
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return null;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }

  if (parsed.rss && typeof parsed.rss === "object") {
    const rss = parsed.rss as Record<string, unknown>;
    if (rss.channel && typeof rss.channel === "object") {
      return parseRssChannel(rss.channel as Record<string, unknown>, null, options);
    }
  }

  if (parsed["rdf:RDF"] && typeof parsed["rdf:RDF"] === "object") {
    const rdf = parsed["rdf:RDF"] as Record<string, unknown>;
    if (rdf.channel && typeof rdf.channel === "object") {
      return parseRssChannel(rdf.channel as Record<string, unknown>, asArray(rdf.item), options);
    }
  }

  if (parsed.feed && typeof parsed.feed === "object") {
    return parseAtomFeed(parsed.feed as Record<string, unknown>, options);
  }

  return null;
}

export function parseFeedOrThrow(rawText: string, options: ParseFeedOptions): ParsedFeed {
  const parsed = tryParseFeed(rawText, options);
  if (!parsed) {
    throw new ParseError("Document is not a valid RSS, Atom, or JSON Feed", {
      url: options.feedUrl,
    });
  }
  return parsed;
}
