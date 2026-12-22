import { parseHTML } from "linkedom";
import { tryNormalizeExternalUrl } from "../domain/url.ts";
import { prepareLazyImagesInDocument } from "./image-resolver.ts";
import { collapseWhitespace, escapeAttrValue, truncateText } from "./utils.ts";

const ELEMENT_NODE = 1;
const COMMENT_NODE = 8;

const TRACKING_URL_PATTERNS: readonly RegExp[] = [
  /feedburner\.com\/~r\//i,
  /doubleclick\.net/i,
  /google-analytics\.com/i,
  /googletagmanager\.com/i,
  /facebook\.com\/tr/i,
  /pixel\./i,
  /\/pixel(\.|\/|$)/i,
  /\/beacon(\.|\/|$)/i,
  /1x1\.(gif|png|jpg|webp)/i,
  /open\.substack\.com\/.*\/track/i,
  /list-manage\.com\/track\/open/i,
  /mailchimp\.com\/track/i,
  /email\.mg\./i,
  /trk\./i,
];

/**
 * Elements whose entire subtree (including text content) must be removed.
 */
const DROP_SUBTREE_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "svg",
  "math",
  "canvas",
  "audio",
  "video",
  "source",
  "track",
  "template",
  "noscript",
  "head",
  "meta",
  "link",
  "base",
  "title",
]);

/**
 * Strictly allowlisted structural & typographic HTML tags for reader rendering.
 * Any tag not in ALLOWED_TAGS (and not in DROP_SUBTREE_TAGS) is unwrapped to its children.
 */
const ALLOWED_TAGS = new Set([
  "a",
  "abbr",
  "article",
  "b",
  "blockquote",
  "br",
  "caption",
  "cite",
  "code",
  "dd",
  "del",
  "details",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "pre",
  "q",
  "s",
  "section",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
]);

const PRUNABLE_EMPTY_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "figure",
  "figcaption",
  "blockquote",
  "span",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

const GLOBAL_ALLOWED_ATTRS = new Set(["title", "dir", "lang"]);

const TAG_ALLOWED_ATTRS: Record<string, ReadonlySet<string>> = {
  a: new Set(["href", "rel", "target"]),
  blockquote: new Set(["cite"]),
  img: new Set(["src", "alt", "width", "height", "loading"]),
  q: new Set(["cite"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan", "scope"]),
  time: new Set(["datetime"]),
};

export interface SanitizeOptions {
  baseUrl: string;
  rewriteImageUrl?: (absoluteImageUrl: string) => string;
}

export function isTrackingImageUrl(absoluteSrc: string): boolean {
  return TRACKING_URL_PATTERNS.some((pattern) => pattern.test(absoluteSrc));
}

function isTrackingPixelImage(img: Element, absoluteSrc: string): boolean {
  const widthAttr = img.getAttribute("width")?.trim();
  const heightAttr = img.getAttribute("height")?.trim();
  const width = widthAttr ? Number.parseInt(widthAttr, 10) : Number.NaN;
  const height = heightAttr ? Number.parseInt(heightAttr, 10) : Number.NaN;

  if ((Number.isFinite(width) && width <= 1) || (Number.isFinite(height) && height <= 1)) {
    return true;
  }

  return isTrackingImageUrl(absoluteSrc);
}

function normalizePositiveIntAttr(el: Element, attr: "width" | "height"): void {
  const raw = el.getAttribute(attr)?.trim();
  if (!raw) {
    return;
  }
  const match = raw.match(/^(\d+)(?:px)?$/i);
  if (!match?.[1]) {
    el.removeAttribute(attr);
    return;
  }
  const value = Number.parseInt(match[1], 10);
  if (value <= 1 || value > 10_000) {
    el.removeAttribute(attr);
  } else {
    el.setAttribute(attr, String(value));
  }
}

function stripUnsafeSubtrees(node: Node): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === COMMENT_NODE) {
      child.parentNode?.removeChild(child);
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) {
      continue;
    }
    const el = child as Element;
    if (DROP_SUBTREE_TAGS.has(el.tagName.toLowerCase())) {
      el.remove();
      continue;
    }
    stripUnsafeSubtrees(el);
  }
}

function sanitizeNode(node: Node, options: SanitizeOptions, seenImages: Set<string>): void {
  // Walk a static snapshot of childNodes because we may remove/unwrap children in place.
  const children = Array.from(node.childNodes);
  for (const child of children) {
    if (child.nodeType === COMMENT_NODE) {
      child.parentNode?.removeChild(child);
      continue;
    }

    if (child.nodeType !== ELEMENT_NODE) {
      continue;
    }

    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (DROP_SUBTREE_TAGS.has(tag)) {
      el.remove();
      continue;
    }

    // Recurse into children first so unwrapping preserves already-sanitized descendants.
    sanitizeNode(el, options, seenImages);

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap unknown/benign wrapper tags (e.g., <font>, <center>, <picture>)
      const parent = el.parentNode;
      if (parent) {
        while (el.firstChild) {
          parent.insertBefore(el.firstChild, el);
        }
        el.remove();
      }
      continue;
    }

    // Strip every attribute not explicitly allowlisted for this tag (blocks all on*, style, srcset, data-*)
    const tagAllowed = TAG_ALLOWED_ATTRS[tag];
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const allowed = GLOBAL_ALLOWED_ATTRS.has(name) || Boolean(tagAllowed?.has(name));
      if (!allowed) {
        el.removeAttribute(attr.name);
      }
    }

    if (tag === "a") {
      const rawHref = el.getAttribute("href");
      const normalized = rawHref ? tryNormalizeExternalUrl(rawHref, options.baseUrl) : null;
      if (!normalized) {
        el.removeAttribute("href");
        el.removeAttribute("target");
        el.removeAttribute("rel");
      } else {
        el.setAttribute("href", normalized);
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer nofollow");
      }
    }

    if (tag === "blockquote" || tag === "q") {
      const rawCite = el.getAttribute("cite");
      if (rawCite) {
        const normalized = tryNormalizeExternalUrl(rawCite, options.baseUrl);
        if (!normalized) {
          el.removeAttribute("cite");
        } else {
          el.setAttribute("cite", normalized);
        }
      }
    }

    if (tag === "img") {
      const rawSrc = el.getAttribute("src");
      if (!rawSrc) {
        el.remove();
        continue;
      }
      const absoluteSrc = tryNormalizeExternalUrl(rawSrc, options.baseUrl);
      if (!absoluteSrc || isTrackingPixelImage(el, absoluteSrc)) {
        el.remove();
        continue;
      }
      // Deduplicate identical images (e.g. lazy <img> + promoted <noscript><img> pair)
      if (seenImages.has(absoluteSrc)) {
        el.remove();
        continue;
      }
      seenImages.add(absoluteSrc);
      normalizePositiveIntAttr(el, "width");
      normalizePositiveIntAttr(el, "height");
      const finalSrc = options.rewriteImageUrl ? options.rewriteImageUrl(absoluteSrc) : absoluteSrc;
      el.setAttribute("src", finalSrc);
      el.setAttribute("loading", "lazy");
      continue;
    }

    // Prune empty container elements left behind after stripping trackers/scripts/duplicates
    if (
      PRUNABLE_EMPTY_TAGS.has(tag) &&
      !collapseWhitespace(el.textContent) &&
      !el.querySelector("img, hr, table")
    ) {
      el.remove();
    }
  }
}

/**
 * Fail-closed allowlist DOM sanitizer for untrusted article/feed HTML:
 * - promotes lazy-loaded images (data-src, srcset, <picture>, <noscript><img>) before stripping
 * - removes scripts, styles, iframes, svgs, forms, comments, and all event handlers
 * - resolves relative links/images and removes UTM/tracking params from links
 * - strips 1x1 tracking pixels, duplicate images, and known tracker beacons
 * - strips srcset/picture sources and rewrites img[src] through the local privacy proxy
 */
export function sanitizeArticleHtml(rawHtml: string, options: SanitizeOptions): string {
  if (!rawHtml.trim()) {
    return "";
  }

  const { document } = parseHTML(`<!doctype html><html><body>${rawHtml}</body></html>`);
  prepareLazyImagesInDocument(document as unknown as Document, options.baseUrl);
  sanitizeNode(document.body, options, new Set<string>());
  return document.body.innerHTML.trim();
}

export function buildSanitizedLeadFigureHtml(
  rawImageUrl: string,
  altText: string | null,
  options: SanitizeOptions,
  caption?: string | null,
): string | null {
  const normalized = tryNormalizeExternalUrl(rawImageUrl, options.baseUrl);
  if (!normalized || isTrackingImageUrl(normalized)) {
    return null;
  }
  const safeAlt = escapeAttrValue(altText ?? "");
  const cleanCaption = collapseWhitespace(caption);
  const captionHtml = cleanCaption
    ? `<figcaption>${escapeAttrValue(cleanCaption)}</figcaption>`
    : "";
  const candidateHtml = `<figure><img src="${normalized}" alt="${safeAlt}" />${captionHtml}</figure>`;
  const sanitized = sanitizeArticleHtml(candidateHtml, options);
  return sanitized || null;
}

export function htmlToPlainSummary(htmlOrText: string, maxLength = 280): string {
  const { document } = parseHTML(`<!doctype html><html><body>${htmlOrText}</body></html>`);
  stripUnsafeSubtrees(document.body);
  const collapsed = collapseWhitespace(document.body.textContent);
  return truncateText(collapsed, maxLength);
}
