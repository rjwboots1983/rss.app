import { parseHTML } from "linkedom";
import { ValidationError } from "../domain/errors.ts";
import type { PreviewArticle } from "../domain/types.ts";
import { tryNormalizeExternalUrl } from "../domain/url.ts";

export interface ScrapedIndexResult {
  title: string;
  siteUrl: string;
  usedSelector: string | null;
  items: PreviewArticle[];
}

const HEURISTIC_SELECTORS: readonly string[] = [
  "article h1 a[href], article h2 a[href], article h3 a[href]",
  "main h1 a[href], main h2 a[href], main h3 a[href]",
  "[role='main'] h1 a[href], [role='main'] h2 a[href], [role='main'] h3 a[href]",
  "article a[href]",
  "main .post a[href], main .entry a[href], main .article a[href]",
  ".post h2 a[href], .entry h2 a[href], .article h2 a[href]",
  "h2 a[href], h3 a[href]",
];

const IGNORED_PATH_SEGMENTS = [
  "/tag/",
  "/tags/",
  "/category/",
  "/categories/",
  "/author/",
  "/authors/",
  "/login",
  "/signin",
  "/signup",
  "/register",
  "/about",
  "/contact",
  "/privacy",
  "/terms",
  "/cookie",
  "/search",
  "/feed",
  "/rss",
];

function isInsideChrome(el: Element): boolean {
  let current: Element | null = el.parentElement;
  while (current) {
    const tag = current.tagName.toLowerCase();
    if (tag === "nav" || tag === "footer" || tag === "aside") {
      return true;
    }
    if (tag === "header") {
      // Allow <header> inside <article> (common HTML5 pattern for article headline headers)
      const parentTag = current.parentElement?.tagName.toLowerCase();
      if (parentTag !== "article") {
        return true;
      }
    }
    const role = current.getAttribute("role")?.toLowerCase();
    if (role === "navigation" || role === "contentinfo" || role === "banner") {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function findEnclosingContainer(el: Element): Element | null {
  let current: Element | null = el.parentElement;
  let depth = 0;
  while (current && depth < 5) {
    const tag = current.tagName.toLowerCase();
    if (tag === "article" || tag === "li" || tag === "section") {
      return current;
    }
    const cls = (current.getAttribute("class") ?? "").toLowerCase();
    if (/\b(post|article|entry|story|card|item)\b/.test(cls)) {
      return current;
    }
    current = current.parentElement;
    depth += 1;
  }
  return el.parentElement;
}

function extractPublishedDate(container: Element | null): string | null {
  if (!container) {
    return null;
  }
  const timeEl = container.querySelector("time[datetime]") ?? container.querySelector("time");
  if (!timeEl) {
    return null;
  }
  const raw = timeEl.getAttribute("datetime") ?? timeEl.textContent?.trim() ?? "";
  if (!raw) {
    return null;
  }
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? null : new Date(ts).toISOString();
}

function extractSnippet(container: Element | null, title: string): string | null {
  if (!container) {
    return null;
  }
  for (const p of Array.from(container.querySelectorAll("p"))) {
    const text = (p.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length >= 25 && text !== title) {
      return text.length > 260 ? `${text.slice(0, 259).trimEnd()}…` : text;
    }
  }
  return null;
}

function isLikelyArticleLink(
  anchor: Element,
  resolvedUrl: string,
  pageUrl: string,
  strictHeuristics: boolean,
): boolean {
  const title = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!title) {
    return false;
  }
  if (resolvedUrl === pageUrl) {
    return false;
  }

  if (!strictHeuristics) {
    return true;
  }

  if (isInsideChrome(anchor)) {
    return false;
  }

  const parentTag = anchor.parentElement?.tagName.toLowerCase() ?? "";
  const inHeading =
    parentTag === "h1" || parentTag === "h2" || parentTag === "h3" || parentTag === "h4";
  if (!inHeading && title.length < 12) {
    return false;
  }

  const parsed = new URL(resolvedUrl);
  const pathLower = parsed.pathname.toLowerCase();
  if (pathLower === "/" || pathLower === "") {
    return false;
  }

  if (IGNORED_PATH_SEGMENTS.some((seg) => pathLower === seg || pathLower.startsWith(seg))) {
    return false;
  }

  return true;
}

function extractAnchorsFromElements(elements: Element[]): Element[] {
  const anchors: Element[] = [];
  for (const el of elements) {
    if (el.tagName.toLowerCase() === "a" && el.getAttribute("href")) {
      anchors.push(el);
      continue;
    }
    // If user provided a container selector like "article.news-card", pick its primary heading/link.
    const inner =
      el.querySelector("h1 a[href], h2 a[href], h3 a[href]") ?? el.querySelector("a[href]");
    if (inner) {
      anchors.push(inner);
    }
  }
  return anchors;
}

function collectArticles(
  anchors: Element[],
  pageUrl: string,
  strictHeuristics: boolean,
  maxItems = 50,
): PreviewArticle[] {
  const seen = new Set<string>();
  const articles: PreviewArticle[] = [];

  for (const anchor of anchors) {
    if (articles.length >= maxItems) {
      break;
    }
    const rawHref = anchor.getAttribute("href");
    if (!rawHref || rawHref.startsWith("#")) {
      continue;
    }
    const resolved = tryNormalizeExternalUrl(rawHref, pageUrl);
    if (!resolved || seen.has(resolved)) {
      continue;
    }

    if (!isLikelyArticleLink(anchor, resolved, pageUrl, strictHeuristics)) {
      continue;
    }

    const title = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();
    const container = findEnclosingContainer(anchor);
    seen.add(resolved);
    articles.push({
      title,
      url: resolved,
      summary: extractSnippet(container, title),
      publishedAt: extractPublishedDate(container),
    });
  }

  return articles;
}

/**
 * Turns a non-RSS HTML index page into a list of candidate articles using either:
 * 1) An explicit user-provided CSS selector, or
 * 2) Structural heuristics (articles, main headings, semantic containers).
 */
export function scrapeHtmlIndexPage(
  html: string,
  pageUrl: string,
  cssSelector?: string | null,
): ScrapedIndexResult {
  const { document } = parseHTML(html);
  const title = document.querySelector("title")?.textContent?.trim() || new URL(pageUrl).hostname;
  const canonicalPageUrl = tryNormalizeExternalUrl(pageUrl) ?? pageUrl;

  const trimmedSelector = cssSelector?.trim();
  if (trimmedSelector) {
    let matched: Element[];
    try {
      matched = Array.from(document.querySelectorAll(trimmedSelector));
    } catch {
      throw new ValidationError(`Invalid CSS selector: ${trimmedSelector}`);
    }
    const anchors = extractAnchorsFromElements(matched);
    const items = collectArticles(anchors, canonicalPageUrl, false);
    return {
      title,
      siteUrl: canonicalPageUrl,
      usedSelector: trimmedSelector,
      items,
    };
  }

  let bestSelector: string | null = null;
  let bestItems: PreviewArticle[] = [];

  for (const selector of HEURISTIC_SELECTORS) {
    const matched = Array.from(document.querySelectorAll(selector));
    if (matched.length === 0) {
      continue;
    }
    const items = collectArticles(matched, canonicalPageUrl, true);
    if (items.length >= 2) {
      return {
        title,
        siteUrl: canonicalPageUrl,
        usedSelector: selector,
        items,
      };
    }
    if (items.length > bestItems.length) {
      bestItems = items;
      bestSelector = selector;
    }
  }

  return {
    title,
    siteUrl: canonicalPageUrl,
    usedSelector: bestSelector,
    items: bestItems,
  };
}
