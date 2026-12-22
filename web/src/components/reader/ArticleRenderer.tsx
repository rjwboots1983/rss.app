import { Fragment, type ReactNode, createElement, useMemo } from "react";
import { ArticleImage, type LightboxImage } from "./ArticleImage.tsx";

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const ALLOWED_RENDER_TAGS = new Set([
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

const VOID_TAGS = new Set(["br", "hr"]);

function isSafeExternalHref(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function isSafeProxiedImageSrc(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.startsWith("/api/v1/media/proxy?")) {
    return raw;
  }
  return isSafeExternalHref(raw);
}

function parseOptionalInt(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 1 && n <= 10_000 ? n : undefined;
}

interface RenderContext {
  insideLink: boolean;
  figureCaption: string | null;
  onOpenLightbox: (image: LightboxImage) => void;
}

function renderDomNode(node: Node, key: string, ctx: RenderContext): ReactNode {
  if (node.nodeType === TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (!ALLOWED_RENDER_TAGS.has(tag)) {
    const children = renderChildren(el, key, ctx);
    return children.length > 0 ? <Fragment key={key}>{children}</Fragment> : null;
  }

  if (tag === "img") {
    const src = isSafeProxiedImageSrc(el.getAttribute("src"));
    if (!src) {
      return null;
    }
    const width = parseOptionalInt(el.getAttribute("width"));
    const height = parseOptionalInt(el.getAttribute("height"));
    return (
      <ArticleImage
        key={`${key}:${src}`}
        src={src}
        alt={el.getAttribute("alt") ?? ""}
        caption={ctx.figureCaption}
        {...(width !== undefined ? { width } : {})}
        {...(height !== undefined ? { height } : {})}
        insideLink={ctx.insideLink}
        onOpenLightbox={ctx.onOpenLightbox}
      />
    );
  }

  if (VOID_TAGS.has(tag)) {
    return createElement(tag, { key });
  }

  const nextCtx: RenderContext =
    tag === "a"
      ? { ...ctx, insideLink: true }
      : tag === "figure"
        ? {
            ...ctx,
            figureCaption: el.querySelector("figcaption")?.textContent?.trim() || null,
          }
        : ctx;

  const props: Record<string, unknown> = { key };

  const title = el.getAttribute("title");
  if (title) props.title = title;
  const dir = el.getAttribute("dir");
  if (dir === "ltr" || dir === "rtl" || dir === "auto") props.dir = dir;
  const lang = el.getAttribute("lang");
  if (lang) props.lang = lang;

  if (tag === "a") {
    const href = isSafeExternalHref(el.getAttribute("href"));
    if (href) {
      props.href = href;
      props.target = "_blank";
      props.rel = "noopener noreferrer nofollow";
    }
  } else if (tag === "blockquote" || tag === "q") {
    const cite = isSafeExternalHref(el.getAttribute("cite"));
    if (cite) props.cite = cite;
  } else if (tag === "td" || tag === "th") {
    const colSpan = parseOptionalInt(el.getAttribute("colspan"));
    const rowSpan = parseOptionalInt(el.getAttribute("rowspan"));
    if (colSpan !== undefined) props.colSpan = colSpan;
    if (rowSpan !== undefined) props.rowSpan = rowSpan;
    if (tag === "th") {
      const scope = el.getAttribute("scope");
      if (scope === "col" || scope === "row" || scope === "colgroup" || scope === "rowgroup") {
        props.scope = scope;
      }
    }
  } else if (tag === "time") {
    const dateTime = el.getAttribute("datetime");
    if (dateTime) props.dateTime = dateTime;
  }

  const children = renderChildren(el, key, nextCtx);

  if (tag === "table") {
    return (
      <div key={key} className="article-table-scroll">
        {createElement("table", {}, children)}
      </div>
    );
  }

  return createElement(tag, props, children);
}

function renderChildren(parent: Element, parentKey: string, ctx: RenderContext): ReactNode[] {
  const out: ReactNode[] = [];
  const list = Array.from(parent.childNodes);
  for (let i = 0; i < list.length; i += 1) {
    const child = list[i];
    if (!child) continue;
    const rendered = renderDomNode(child, `${parentKey}.${i}`, ctx);
    if (rendered !== null && rendered !== undefined && rendered !== "") {
      out.push(rendered);
    }
  }
  return out;
}

export interface ParsedArticleContent {
  nodes: ReactNode[];
  wordCount: number;
  readingMinutes: number | null;
}

const SHORT_EXCERPT_WORD_LIMIT = 140;

/**
 * Determines whether a feed's inline HTML looks like a short excerpt/teaser
 * rather than a complete full-text article.
 */
export function isShortFeedExcerpt(html: string | null): boolean {
  if (!html) {
    return true;
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const text = (doc.body.textContent ?? "").trim();
  if (!text) {
    return true;
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < SHORT_EXCERPT_WORD_LIMIT) {
    return true;
  }
  return /(\.\.\.|…)\s*$/.test(text) && words < 260;
}

/**
 * Single-pass DOMParser hook that transforms sanitized HTML into an allowlisted React tree
 * while computing word count and estimated reading time without parsing twice.
 */
export function useParsedArticle(
  html: string | null,
  onOpenLightbox: (image: LightboxImage) => void,
): ParsedArticleContent | null {
  return useMemo(() => {
    if (!html) {
      return null;
    }
    const doc = new DOMParser().parseFromString(html, "text/html");
    const text = (doc.body.textContent ?? "").trim();
    const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const readingMinutes = wordCount >= 40 ? Math.max(1, Math.round(wordCount / 220)) : null;

    const nodes = renderChildren(doc.body, "root", {
      insideLink: false,
      figureCaption: null,
      onOpenLightbox,
    });

    return { nodes, wordCount, readingMinutes };
  }, [html, onOpenLightbox]);
}

interface ArticleRendererProps {
  nodes: ReactNode[];
}

export function ArticleRenderer({ nodes }: ArticleRendererProps) {
  return <div className="article-body">{nodes}</div>;
}
