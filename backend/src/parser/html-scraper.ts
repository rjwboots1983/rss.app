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

const STRUCTURAL_SELECTORS: readonly string[] = [
  "article h1 a[href], article h2 a[href], article h3 a[href]",
  "article a[href] h1, article a[href] h2, article a[href] h3",
  "main h1 a[href], main h2 a[href], main h3 a[href]",
  "main a[href] h1, main a[href] h2, main a[href] h3",
  "[role='main'] h1 a[href], [role='main'] h2 a[href], [role='main'] h3 a[href]",
  "[role='main'] a[href] h1, [role='main'] a[href] h2, [role='main'] a[href] h3",
  "article a[href]",
  "main .post a[href], main .entry a[href], main .article a[href]",
  ".post h2 a[href], .entry h2 a[href], .article h2 a[href]",
  "h2 a[href], h3 a[href]",
  "a[href] h2, a[href] h3",
];

/**
 * Fallback selectors for modern SPA / Next.js / CSS-module news sites
 * that wrap entire cards in <a> inside <main> without <article> or <h2> tags.
 */
const CARD_FALLBACK_SELECTORS: readonly string[] = [
  "main li a[href], [role='main'] li a[href]",
  "main a[href], [role='main'] a[href]",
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
  "/over-",
  "/contact",
  "/privacy",
  "/terms",
  "/voorwaarden",
  "/cookie",
  "/search",
  "/zoeken",
  "/feed",
  "/rss",
  "/weather",
  "/weer",
  "/tv-gids",
  "/uitzendingen",
];

const ARTICLE_PATH_HINT =
  /\/(article|articles|artikel|artikelen|story|stories|post|posts|news|nieuws|blog|entry|entries|liveblog|video|collectie|\d{4}\/\d{2})\//i;

function collapseWhitespace(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

function isInsideChrome(el: Element): boolean {
  let current: Element | null = el.parentElement;
  while (current) {
    const tag = current.tagName.toLowerCase();
    if (tag === "nav" || tag === "footer" || tag === "aside") {
      return true;
    }
    if (tag === "header") {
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

/**
 * Extracts a clean headline from an anchor, avoiding concatenating card title + description
 * when modern card layouts wrap multiple <p>/<div> blocks inside a single <a>.
 */
function extractAnchorTitle(anchor: Element): string {
  const innerHeading = anchor.querySelector("h1, h2, h3, h4");
  if (innerHeading) {
    const text = collapseWhitespace(innerHeading.textContent);
    if (text) return text;
  }

  for (const child of Array.from(anchor.querySelectorAll("[class]"))) {
    const cls = (child.getAttribute("class") ?? "").toLowerCase();
    if (/(^|[_\-\s])(title|headline|heading)([_\-\s]|$)/.test(cls)) {
      const text = collapseWhitespace(child.textContent);
      if (text.length >= 8) return text;
    }
  }

  const paragraphs = Array.from(anchor.querySelectorAll("p"))
    .map((p) => collapseWhitespace(p.textContent))
    .filter((t) => t.length >= 8);
  if (paragraphs.length >= 2 && paragraphs[0]) {
    return paragraphs[0];
  }

  return collapseWhitespace(anchor.textContent);
}

function extractPublishedDate(anchor: Element, container: Element | null): string | null {
  const timeEl =
    anchor.querySelector("time[datetime]") ??
    anchor.querySelector("time") ??
    container?.querySelector("time[datetime]") ??
    container?.querySelector("time") ??
    null;
  if (!timeEl) {
    return null;
  }
  const raw = timeEl.getAttribute("datetime") ?? collapseWhitespace(timeEl.textContent);
  if (!raw) {
    return null;
  }
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? null : new Date(ts).toISOString();
}

function extractSnippet(anchor: Element, container: Element | null, title: string): string | null {
  // 1. Check semantic description/summary elements inside card-wrapped anchors
  for (const child of Array.from(anchor.querySelectorAll("[class]"))) {
    const cls = (child.getAttribute("class") ?? "").toLowerCase();
    if (/(^|[_\-\s])(description|summary|excerpt|intro|lead|teaser)([_\-\s]|$)/.test(cls)) {
      const text = collapseWhitespace(child.textContent);
      if (text.length >= 20 && text !== title) {
        return text.length > 260 ? `${text.slice(0, 259).trimEnd()}…` : text;
      }
    }
  }

  // 2. Check paragraphs inside the anchor or enclosing card container
  const scopes = [anchor, ...(container ? [container] : [])];
  for (const scope of scopes) {
    for (const p of Array.from(scope.querySelectorAll("p"))) {
      const text = collapseWhitespace(p.textContent);
      if (text.length >= 25 && text !== title) {
        return text.length > 260 ? `${text.slice(0, 259).trimEnd()}…` : text;
      }
    }
  }
  return null;
}

function looksLikeArticleUrlPath(pathname: string): boolean {
  if (ARTICLE_PATH_HINT.test(pathname)) {
    return true;
  }
  // Slugged editorial paths typically contain a segment with 3+ hyphen-separated words
  const segments = pathname.split("/").filter(Boolean);
  return segments.some((seg) => seg.split("-").length >= 4 && seg.length >= 18);
}

function isLikelyArticleLink(
  anchor: Element,
  title: string,
  resolvedUrl: string,
  pageUrl: string,
  mode: "explicit" | "structural" | "card_fallback",
): boolean {
  if (!title) {
    return false;
  }
  if (resolvedUrl === pageUrl) {
    return false;
  }

  if (mode === "explicit") {
    return true;
  }

  if (isInsideChrome(anchor)) {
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

  if (mode === "card_fallback") {
    const pageHost = new URL(pageUrl).hostname.toLowerCase();
    if (parsed.hostname.toLowerCase() !== pageHost) {
      return false;
    }
    if (title.length < 20) {
      return false;
    }
    return looksLikeArticleUrlPath(parsed.pathname);
  }

  const parentTag = anchor.parentElement?.tagName.toLowerCase() ?? "";
  const inHeading =
    parentTag === "h1" ||
    parentTag === "h2" ||
    parentTag === "h3" ||
    parentTag === "h4" ||
    Boolean(anchor.querySelector("h1, h2, h3, h4"));
  if (!inHeading && title.length < 12) {
    return false;
  }

  return true;
}

function resolveToAnchors(elements: Element[]): Element[] {
  const anchors: Element[] = [];
  for (const el of elements) {
    if (el.tagName.toLowerCase() === "a" && el.getAttribute("href")) {
      anchors.push(el);
      continue;
    }
    // Handle selectors like "a[href] h2" by walking up to the enclosing <a>
    const parentAnchor = el.closest("a[href]");
    if (parentAnchor) {
      anchors.push(parentAnchor);
      continue;
    }
    // Handle container selectors like "article.news-card" by picking the primary link inside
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
  mode: "explicit" | "structural" | "card_fallback",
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

    const title = extractAnchorTitle(anchor);
    if (!isLikelyArticleLink(anchor, title, resolved, pageUrl, mode)) {
      continue;
    }

    const container = findEnclosingContainer(anchor);
    seen.add(resolved);
    articles.push({
      title,
      url: resolved,
      summary: extractSnippet(anchor, container, title),
      publishedAt: extractPublishedDate(anchor, container),
    });
  }

  return articles;
}

/**
 * Turns a non-RSS HTML index page into a list of candidate articles using either:
 * 1) An explicit user-provided CSS selector,
 * 2) Semantic structural heuristics (articles, main headings, heading-wrapped anchors), or
 * 3) Modern SPA/card-list fallback heuristics (main list anchors with editorial slug URLs).
 */
export function scrapeHtmlIndexPage(
  html: string,
  pageUrl: string,
  cssSelector?: string | null,
): ScrapedIndexResult {
  const { document } = parseHTML(html);
  const title =
    collapseWhitespace(document.querySelector("title")?.textContent) || new URL(pageUrl).hostname;
  const canonicalPageUrl = tryNormalizeExternalUrl(pageUrl) ?? pageUrl;

  const trimmedSelector = cssSelector?.trim();
  if (trimmedSelector) {
    let matched: Element[];
    try {
      matched = Array.from(document.querySelectorAll(trimmedSelector));
    } catch {
      throw new ValidationError(`Invalid CSS selector: ${trimmedSelector}`);
    }
    const anchors = resolveToAnchors(matched);
    const items = collectArticles(anchors, canonicalPageUrl, "explicit");
    return {
      title,
      siteUrl: canonicalPageUrl,
      usedSelector: trimmedSelector,
      items,
    };
  }

  let bestSelector: string | null = null;
  let bestItems: PreviewArticle[] = [];

  for (const selector of STRUCTURAL_SELECTORS) {
    const matched = Array.from(document.querySelectorAll(selector));
    if (matched.length === 0) {
      continue;
    }
    const items = collectArticles(resolveToAnchors(matched), canonicalPageUrl, "structural");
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

  for (const selector of CARD_FALLBACK_SELECTORS) {
    const matched = Array.from(document.querySelectorAll(selector));
    if (matched.length === 0) {
      continue;
    }
    const items = collectArticles(resolveToAnchors(matched), canonicalPageUrl, "card_fallback");
    if (items.length >= 2) {
      // Keep usedSelector null so refreshes keep running the article-URL & chrome heuristics
      // instead of locking in a broad unfiltered CSS selector.
      return {
        title,
        siteUrl: canonicalPageUrl,
        usedSelector: null,
        items,
      };
    }
    if (items.length > bestItems.length) {
      bestItems = items;
      bestSelector = null;
    }
  }

  return {
    title,
    siteUrl: canonicalPageUrl,
    usedSelector: bestSelector,
    items: bestItems,
  };
}
