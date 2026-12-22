import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { ParseError } from "../domain/errors.ts";
import { tryNormalizeExternalUrl } from "../domain/url.ts";
import { prepareLazyImagesInDocument } from "./image-resolver.ts";
import {
  buildSanitizedLeadFigureHtml,
  htmlToPlainSummary,
  isTrackingImageUrl,
  sanitizeArticleHtml,
} from "./sanitizer.ts";
import { collapseWhitespace, hostnameFallback } from "./utils.ts";

export interface ExtractedArticle {
  title: string;
  byline: string | null;
  excerpt: string | null;
  contentHtml: string;
}

export interface ExtractArticleOptions {
  articleUrl: string;
  rewriteImageUrl?: (absoluteImageUrl: string) => string;
}

interface HeroImageCandidate {
  url: string;
  alt: string | null;
  caption: string | null;
}

const META_IMAGE_SELECTORS = [
  'meta[property="og:image:secure_url"]',
  'meta[property="og:image"]',
  'meta[name="twitter:image:src"]',
  'meta[name="twitter:image"]',
] as const;

const META_IMAGE_ALT_SELECTORS = [
  'meta[property="og:image:alt"]',
  'meta[name="twitter:image:alt"]',
] as const;

const AVATAR_URL_PATTERN =
  /(^|[/_-])(avatar|author|profile|headshot|sqr\d{2,3}|icon|logo)([/_.-]|$)/i;

function decodeImageUrlForInspection(rawSrc: string): string {
  if (rawSrc.startsWith("/api/v1/media/proxy?")) {
    const params = new URLSearchParams(rawSrc.slice("/api/v1/media/proxy?".length));
    const target = params.get("url");
    if (target) {
      return target;
    }
  }
  try {
    return decodeURIComponent(rawSrc);
  } catch {
    return rawSrc;
  }
}

function isLikelyAvatarOrSmallIcon(img: Element, byline: string | null): boolean {
  const src = decodeImageUrlForInspection(img.getAttribute("src") ?? "");
  if (AVATAR_URL_PATTERN.test(src)) {
    return true;
  }

  const width = Number.parseInt(img.getAttribute("width") ?? "", 10);
  const height = Number.parseInt(img.getAttribute("height") ?? "", 10);
  if (Number.isFinite(width) && Number.isFinite(height) && width <= 160 && height <= 160) {
    return true;
  }

  const alt = collapseWhitespace(img.getAttribute("alt")).toLowerCase();
  const cleanByline = collapseWhitespace(byline).toLowerCase();
  if (alt && cleanByline && (cleanByline.includes(alt) || alt.includes(cleanByline))) {
    return true;
  }

  return false;
}

function hasSubstantiveEditorialImage(sanitizedHtml: string, byline: string | null): boolean {
  if (!/<img\b/i.test(sanitizedHtml)) {
    return false;
  }
  const { document } = parseHTML(`<!doctype html><html><body>${sanitizedHtml}</body></html>`);
  const imgs = Array.from(document.body.querySelectorAll("img"));
  return imgs.some((img) => !isLikelyAvatarOrSmallIcon(img, byline));
}

function htmlAlreadyReferencesUrl(sanitizedHtml: string, absoluteUrl: string): boolean {
  return (
    sanitizedHtml.includes(absoluteUrl) || sanitizedHtml.includes(encodeURIComponent(absoluteUrl))
  );
}

function extractLeadFigureFromDom(document: Document, baseUrl: string): HeroImageCandidate | null {
  for (const figure of Array.from(
    document.querySelectorAll("article figure, main figure, [role='main'] figure"),
  )) {
    const img = figure.querySelector("img");
    if (!img || isLikelyAvatarOrSmallIcon(img, null)) {
      continue;
    }
    const rawSrc = img.getAttribute("src");
    if (!rawSrc) {
      continue;
    }
    const normalized = tryNormalizeExternalUrl(rawSrc, baseUrl);
    if (!normalized || isTrackingImageUrl(normalized)) {
      continue;
    }
    const alt = collapseWhitespace(img.getAttribute("alt")) || null;
    const caption = collapseWhitespace(figure.querySelector("figcaption")?.textContent) || null;
    return { url: normalized, alt, caption };
  }
  return null;
}

function extractMetaHeroImage(document: Document, baseUrl: string): HeroImageCandidate | null {
  let imageUrl: string | null = null;
  for (const selector of META_IMAGE_SELECTORS) {
    const raw = document.querySelector(selector)?.getAttribute("content")?.trim();
    if (!raw) {
      continue;
    }
    const normalized = tryNormalizeExternalUrl(raw, baseUrl);
    if (normalized && !isTrackingImageUrl(normalized)) {
      imageUrl = normalized;
      break;
    }
  }
  if (!imageUrl) {
    return null;
  }

  let alt: string | null = null;
  for (const selector of META_IMAGE_ALT_SELECTORS) {
    const rawAlt = collapseWhitespace(document.querySelector(selector)?.getAttribute("content"));
    if (rawAlt) {
      alt = rawAlt;
      break;
    }
  }

  return { url: imageUrl, alt, caption: null };
}

function extractSemanticFallbackHtml(document: Document): string | null {
  const root =
    document.querySelector("article") ??
    document.querySelector("main") ??
    document.querySelector('[role="main"]');
  if (!root) {
    return null;
  }

  // Clone-free extraction: collect meaningful content blocks outside chrome containers
  const clone = root.cloneNode(true) as Element;
  for (const chrome of Array.from(
    clone.querySelectorAll("nav, footer, aside, form, script, style, [role='navigation']"),
  )) {
    chrome.remove();
  }

  const textLen = collapseWhitespace(clone.textContent).length;
  return textLen >= 80 ? clone.innerHTML : null;
}

const CONSENT_HOST_PATTERN = /^(myprivacy|consent|privacy)\./i;
const CONSENT_PATH_PATTERN = /\/(consent|privacy-gate|cookie-consent|gdpr)(\/|$)/i;

function detectConsentWallHost(articleUrl: string): string | null {
  try {
    const parsed = new URL(articleUrl);
    if (CONSENT_HOST_PATTERN.test(parsed.hostname) || CONSENT_PATH_PATTERN.test(parsed.pathname)) {
      return parsed.hostname;
    }
  } catch {
    return null;
  }
  return null;
}

function buildExtractionFailureError(articleUrl: string, fallbackMessage: string): ParseError {
  const consentHost = detectConsentWallHost(articleUrl);
  if (consentHost) {
    return new ParseError(
      `Publisher redirected to a cookie/privacy consent wall (${consentHost}), so full text cannot be extracted automatically. Use 'Open original' to view it in your browser.`,
      { url: articleUrl, reason: "consent_wall", host: consentHost },
    );
  }
  return new ParseError(fallbackMessage, { url: articleUrl });
}

function stripDuplicateLeadingHeading(sanitizedHtml: string, articleTitle: string): string {
  const normalizedTitle = collapseWhitespace(articleTitle).toLowerCase();
  if (!normalizedTitle) {
    return sanitizedHtml;
  }
  const { document } = parseHTML(`<!doctype html><html><body>${sanitizedHtml}</body></html>`);
  const firstEl = document.body.firstElementChild;
  if (!firstEl) {
    return sanitizedHtml;
  }
  const tag = firstEl.tagName.toLowerCase();
  if (tag === "h1" || tag === "h2") {
    const headingText = collapseWhitespace(firstEl.textContent).toLowerCase();
    if (headingText === normalizedTitle) {
      firstEl.remove();
      return document.body.innerHTML.trim();
    }
  }
  return sanitizedHtml;
}

/**
 * Extracts main article body from arbitrary HTML pages using Mozilla Readability
 * (with a semantic <article>/<main> fallback), promotes lazy-loaded images before
 * extraction, recovers hero images when missing, sanitizes all markup, and rewrites
 * images through the local privacy proxy.
 */
export function extractReadableArticle(
  html: string,
  options: ExtractArticleOptions,
): ExtractedArticle {
  const { document } = parseHTML(html);
  const doc = document as unknown as Document;

  // Set document base URI so Readability resolves relative links properly when possible
  const head = doc.querySelector("head");
  if (head && !doc.querySelector("base")) {
    const baseEl = doc.createElement("base");
    baseEl.setAttribute("href", options.articleUrl);
    head.appendChild(baseEl);
  }

  const fallbackTitle =
    collapseWhitespace(doc.querySelector("h1")?.textContent) ||
    collapseWhitespace(doc.querySelector("title")?.textContent) ||
    hostnameFallback(options.articleUrl);

  // Materialize lazy-loaded images & <noscript> fallbacks BEFORE capturing lead figure & running Readability
  prepareLazyImagesInDocument(doc, options.articleUrl);

  // Prefer an in-DOM lead <figure> (which keeps its <figcaption>) before falling back to og:image
  const heroImage =
    extractLeadFigureFromDom(doc, options.articleUrl) ??
    extractMetaHeroImage(doc, options.articleUrl);

  const fallbackHtml = extractSemanticFallbackHtml(doc);

  const reader = new Readability(doc, { charThreshold: 120 });
  const parsed = reader.parse();

  const rawBodyHtml = parsed?.content || fallbackHtml;
  if (!rawBodyHtml) {
    throw buildExtractionFailureError(
      options.articleUrl,
      "Could not extract readable article content from page",
    );
  }

  const sanitizeOpts = {
    baseUrl: options.articleUrl,
    ...(options.rewriteImageUrl ? { rewriteImageUrl: options.rewriteImageUrl } : {}),
  };

  let sanitizedHtml = sanitizeArticleHtml(rawBodyHtml, sanitizeOpts);
  if (!sanitizedHtml && fallbackHtml && fallbackHtml !== rawBodyHtml) {
    sanitizedHtml = sanitizeArticleHtml(fallbackHtml, sanitizeOpts);
  }

  if (!sanitizedHtml) {
    throw buildExtractionFailureError(
      options.articleUrl,
      "Extracted article content was empty after sanitization",
    );
  }

  const title = parsed?.title?.trim() || fallbackTitle;
  const byline = parsed?.byline?.trim() || null;
  sanitizedHtml = stripDuplicateLeadingHeading(sanitizedHtml, title);

  // If the extracted body has no substantive editorial images (ignoring small author avatars),
  // prepend the page's lead figure or og:image hero photo.
  if (
    heroImage &&
    !hasSubstantiveEditorialImage(sanitizedHtml, byline) &&
    !htmlAlreadyReferencesUrl(sanitizedHtml, heroImage.url)
  ) {
    const leadFigure = buildSanitizedLeadFigureHtml(
      heroImage.url,
      heroImage.alt,
      sanitizeOpts,
      heroImage.caption,
    );
    if (leadFigure) {
      sanitizedHtml = `${leadFigure}\n${sanitizedHtml}`;
    }
  }

  const excerpt = parsed?.excerpt?.trim()
    ? htmlToPlainSummary(parsed.excerpt)
    : htmlToPlainSummary(sanitizedHtml);

  return {
    title,
    byline,
    excerpt,
    contentHtml: sanitizedHtml,
  };
}
