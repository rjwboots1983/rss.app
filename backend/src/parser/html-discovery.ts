import { parseHTML } from "linkedom";
import type { DiscoveredFeed, SourceKind } from "../domain/types.ts";
import { tryNormalizeExternalUrl } from "../domain/url.ts";
import { collapseWhitespace, hostnameFallback } from "./utils.ts";

export interface HtmlDiscoveryResult {
  pageTitle: string;
  discoveredFeeds: DiscoveredFeed[];
}

function classifyMimeType(typeAttr: string): Exclude<SourceKind, "html_scrape"> | null {
  const lower = typeAttr.toLowerCase().trim();
  if (lower.includes("rss+xml") || lower === "text/xml" || lower === "application/xml") {
    return "rss";
  }
  if (lower.includes("atom+xml")) {
    return "atom";
  }
  if (lower.includes("feed+json") || lower === "application/json") {
    return "json_feed";
  }
  return null;
}

export function discoverFeedsFromHtml(html: string, pageUrl: string): HtmlDiscoveryResult {
  const { document } = parseHTML(html);
  const pageTitle =
    collapseWhitespace(document.querySelector("title")?.textContent) || hostnameFallback(pageUrl);

  const seen = new Set<string>();
  const discoveredFeeds: DiscoveredFeed[] = [];

  for (const link of Array.from(document.querySelectorAll("link[rel][href]"))) {
    const rel = (link.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.includes("alternate")) {
      continue;
    }
    const typeAttr = link.getAttribute("type") ?? "";
    const kind = classifyMimeType(typeAttr);
    if (!kind) {
      continue;
    }

    const rawHref = link.getAttribute("href") ?? "";
    const resolved = tryNormalizeExternalUrl(rawHref, pageUrl);
    if (!resolved || seen.has(resolved)) {
      continue;
    }
    seen.add(resolved);

    const feedTitle = link.getAttribute("title")?.trim() || `${pageTitle} (${kind.toUpperCase()})`;
    discoveredFeeds.push({
      title: feedTitle,
      url: resolved,
      kind,
    });
  }

  return {
    pageTitle,
    discoveredFeeds,
  };
}
