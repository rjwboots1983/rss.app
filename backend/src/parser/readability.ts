import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { ParseError } from "../domain/errors.ts";
import { htmlToPlainSummary, sanitizeArticleHtml } from "./sanitizer.ts";
import { hostnameFallback } from "./utils.ts";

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

/**
 * Extracts main article body from arbitrary HTML pages using Mozilla Readability,
 * then sanitizes all markup and rewrites images through the local privacy proxy.
 */
export function extractReadableArticle(
  html: string,
  options: ExtractArticleOptions,
): ExtractedArticle {
  const { document } = parseHTML(html);

  // Set document base URI so Readability resolves relative links properly when possible
  const head = document.querySelector("head");
  if (head && !document.querySelector("base")) {
    const baseEl = document.createElement("base");
    baseEl.setAttribute("href", options.articleUrl);
    head.appendChild(baseEl);
  }

  const reader = new Readability(document as unknown as Document);
  const parsed = reader.parse();

  if (!parsed || !parsed.content) {
    throw new ParseError("Could not extract readable article content from page", {
      url: options.articleUrl,
    });
  }

  const sanitizedHtml = sanitizeArticleHtml(parsed.content, {
    baseUrl: options.articleUrl,
    ...(options.rewriteImageUrl ? { rewriteImageUrl: options.rewriteImageUrl } : {}),
  });

  if (!sanitizedHtml) {
    throw new ParseError("Extracted article content was empty after sanitization", {
      url: options.articleUrl,
    });
  }

  const title = parsed.title?.trim() || hostnameFallback(options.articleUrl);
  const byline = parsed.byline?.trim() || null;
  const excerpt = parsed.excerpt?.trim()
    ? htmlToPlainSummary(parsed.excerpt)
    : htmlToPlainSummary(sanitizedHtml);

  return {
    title,
    byline,
    excerpt,
    contentHtml: sanitizedHtml,
  };
}
