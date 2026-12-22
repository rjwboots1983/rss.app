import { tryNormalizeExternalUrl } from "../domain/url.ts";

const LAZY_SRC_ATTRS = [
  "data-src",
  "data-lazy-src",
  "data-original",
  "data-original-src",
  "data-url",
  "data-hi-res-src",
  "data-image",
  "data-actualsrc",
] as const;

const LAZY_SRCSET_ATTRS = ["srcset", "data-srcset", "data-lazy-srcset"] as const;

const PLACEHOLDER_URL_PATTERNS: readonly RegExp[] = [
  /^data:/i,
  /^blob:/i,
  /\/(spacer|blank|transparent|placeholder|grey-placeholder|loading)\.(gif|png|jpg|webp|svg)/i,
  /1x1\.(gif|png|jpg|webp)/i,
];

const IDEAL_MAX_SRCSET_WIDTH = 1600;

interface SrcsetCandidate {
  url: string;
  score: number;
}

function isUsableImageUrl(raw: string | null | undefined, baseUrl: string): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_URL_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return null;
  }
  return tryNormalizeExternalUrl(trimmed, baseUrl);
}

/**
 * Parses an HTML srcset attribute into (url, descriptor) entries following the HTML srcset
 * grammar: URLs may contain internal commas (e.g. CDN transform params `w_800,q_auto`) as
 * long as they are not followed by whitespace or at the end of an entry.
 */
function tokenizeSrcsetEntries(srcset: string): Array<{ rawUrl: string; descriptor: string }> {
  const entries: Array<{ rawUrl: string; descriptor: string }> = [];
  const input = srcset.trim();
  let i = 0;

  while (i < input.length) {
    // Skip leading whitespace and stray commas
    while (i < input.length && (input[i] === "," || /\s/.test(input[i] ?? ""))) {
      i += 1;
    }
    if (i >= input.length) {
      break;
    }

    // Read URL until whitespace (or trailing comma that ends an entry without descriptor)
    const urlStart = i;
    while (i < input.length && !/\s/.test(input[i] ?? "")) {
      i += 1;
    }
    let rawUrl = input.slice(urlStart, i);

    // If URL ended with a comma, this entry has no descriptor
    if (rawUrl.endsWith(",")) {
      rawUrl = rawUrl.replace(/,+$/, "");
      if (rawUrl) {
        entries.push({ rawUrl, descriptor: "" });
      }
      continue;
    }

    // Skip whitespace between URL and optional descriptor
    while (i < input.length && /\s/.test(input[i] ?? "")) {
      i += 1;
    }

    // Read optional descriptor until next comma
    const descStart = i;
    while (i < input.length && input[i] !== ",") {
      i += 1;
    }
    const descriptor = input.slice(descStart, i).trim();
    if (i < input.length && input[i] === ",") {
      i += 1;
    }

    if (rawUrl) {
      entries.push({ rawUrl, descriptor });
    }
  }

  return entries;
}

function scoreSrcsetDescriptor(descriptor: string): number {
  const firstToken = descriptor.split(/\s+/)[0] ?? "";
  if (firstToken.endsWith("w")) {
    const width = Number.parseInt(firstToken.slice(0, -1), 10);
    if (Number.isFinite(width) && width > 0) {
      return width;
    }
  }
  if (firstToken.endsWith("x")) {
    const density = Number.parseFloat(firstToken.slice(0, -1));
    if (Number.isFinite(density) && density > 0) {
      return Math.round(density * 800);
    }
  }
  return 1000;
}

/**
 * Picks the best raster candidate URL from an HTML srcset string.
 * Prefers a high-clarity desktop width (up to 1600w) without pulling huge 4K raw files,
 * falling back to the smallest available candidate above 1600w.
 */
export function pickBestSrcsetUrl(srcset: string, baseUrl: string): string | null {
  const candidates: SrcsetCandidate[] = [];

  for (const entry of tokenizeSrcsetEntries(srcset)) {
    const normalized = isUsableImageUrl(entry.rawUrl, baseUrl);
    if (!normalized) {
      continue;
    }
    candidates.push({
      url: normalized,
      score: scoreSrcsetDescriptor(entry.descriptor),
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  const withinBudget = candidates
    .filter((c) => c.score <= IDEAL_MAX_SRCSET_WIDTH)
    .sort((a, b) => b.score - a.score);
  if (withinBudget[0]) {
    return withinBudget[0].url;
  }
  candidates.sort((a, b) => a.score - b.score);
  return candidates[0]?.url ?? null;
}

/**
 * Resolves the best real HTTP(S) image URL for an <img> element, checking:
 * 1) Standard `src` (ignoring base64/spacer placeholders),
 * 2) Common lazy-loading attributes (`data-src`, `data-lazy-src`, `data-original`, ...),
 * 3) `srcset` / `data-srcset` on the `<img>`,
 * 4) Sibling `<source>` elements inside an enclosing `<picture>`.
 */
export function resolveImageElementSrc(img: Element, baseUrl: string): string | null {
  const directSrc = isUsableImageUrl(img.getAttribute("src"), baseUrl);
  if (directSrc) {
    return directSrc;
  }

  for (const attr of LAZY_SRC_ATTRS) {
    const candidate = isUsableImageUrl(img.getAttribute(attr), baseUrl);
    if (candidate) {
      return candidate;
    }
  }

  for (const attr of LAZY_SRCSET_ATTRS) {
    const rawSet = img.getAttribute(attr);
    if (rawSet) {
      const picked = pickBestSrcsetUrl(rawSet, baseUrl);
      if (picked) {
        return picked;
      }
    }
  }

  const picture = img.parentElement?.tagName.toLowerCase() === "picture" ? img.parentElement : null;
  if (picture) {
    for (const source of Array.from(picture.querySelectorAll("source"))) {
      const typeAttr = (source.getAttribute("type") ?? "").toLowerCase();
      if (typeAttr.includes("svg")) {
        continue;
      }
      for (const attr of LAZY_SRCSET_ATTRS) {
        const rawSet = source.getAttribute(attr);
        if (rawSet) {
          const picked = pickBestSrcsetUrl(rawSet, baseUrl);
          if (picked) {
            return picked;
          }
        }
      }
    }
  }

  return null;
}

/**
 * Promotes fallback <img> tags inside <noscript> blocks and materializes lazy-loaded
 * `data-src` / `<picture><source>` URLs onto `img[src]` so Readability preserves pictures.
 */
export function prepareLazyImagesInDocument(document: Document, baseUrl: string): void {
  for (const noscript of Array.from(document.querySelectorAll("noscript"))) {
    const rawInner = noscript.textContent ?? noscript.innerHTML ?? "";
    if (!/<img\b/i.test(rawInner)) {
      continue;
    }
    const wrapper = document.createElement("div");
    wrapper.innerHTML = rawInner;
    const fallbackImgs = Array.from(wrapper.querySelectorAll("img"));
    if (fallbackImgs.length === 0) {
      continue;
    }
    const parent = noscript.parentNode;
    if (!parent) {
      continue;
    }
    for (const img of fallbackImgs) {
      const resolved = resolveImageElementSrc(img, baseUrl);
      if (resolved) {
        img.setAttribute("src", resolved);
        parent.insertBefore(img, noscript);
      }
    }
    noscript.remove();
  }

  for (const img of Array.from(document.querySelectorAll("img"))) {
    const resolved = resolveImageElementSrc(img, baseUrl);
    if (resolved) {
      img.setAttribute("src", resolved);
    }
  }
}
