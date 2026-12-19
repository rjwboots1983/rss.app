import { XMLParser } from "fast-xml-parser";
import { ValidationError } from "../domain/errors.ts";
import type { Folder, Source, SourceKind } from "../domain/types.ts";
import { tryNormalizeExternalUrl } from "../domain/url.ts";

export interface OpmlOutlineSource {
  title: string;
  url: string;
  siteUrl: string | null;
  folderName: string | null;
  kind: SourceKind | null;
  cssSelector: string | null;
}

const opmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) {
    return [];
  }
  return Array.isArray(val) ? val : [val];
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function parseSourceKind(raw: unknown): SourceKind | null {
  if (raw === "rss" || raw === "atom" || raw === "json_feed" || raw === "html_scrape") {
    return raw;
  }
  return null;
}

function walkOutlines(
  nodes: unknown[],
  currentFolder: string | null,
  out: OpmlOutlineSource[],
): void {
  for (const node of nodes) {
    if (!node || typeof node !== "object") {
      continue;
    }
    const record = node as Record<string, unknown>;
    const rawXmlUrl =
      typeof record["@_xmlUrl"] === "string"
        ? record["@_xmlUrl"]
        : typeof record["@_xmlurl"] === "string"
          ? record["@_xmlurl"]
          : null;
    const rawHtmlUrl =
      typeof record["@_htmlUrl"] === "string"
        ? record["@_htmlUrl"]
        : typeof record["@_htmlurl"] === "string"
          ? record["@_htmlurl"]
          : null;
    const label =
      (typeof record["@_title"] === "string" && record["@_title"].trim()) ||
      (typeof record["@_text"] === "string" && record["@_text"].trim()) ||
      "";

    const children = asArray(record.outline);

    if (rawXmlUrl) {
      const normalizedUrl = tryNormalizeExternalUrl(rawXmlUrl);
      if (normalizedUrl) {
        out.push({
          title: label || new URL(normalizedUrl).hostname,
          url: normalizedUrl,
          siteUrl: rawHtmlUrl ? tryNormalizeExternalUrl(rawHtmlUrl) : null,
          folderName: currentFolder,
          kind: parseSourceKind(record["@_rssappKind"]),
          cssSelector:
            typeof record["@_rssappCssSelector"] === "string" &&
            record["@_rssappCssSelector"].trim()
              ? record["@_rssappCssSelector"].trim()
              : null,
        });
      }
      continue;
    }

    if (children.length > 0) {
      const folderName = label || currentFolder;
      walkOutlines(children, folderName, out);
    }
  }
}

export function parseOpml(xml: string): OpmlOutlineSource[] {
  if (!xml.trim()) {
    throw new ValidationError("OPML document is empty");
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = opmlParser.parse(xml) as Record<string, unknown>;
  } catch {
    throw new ValidationError("Malformed OPML XML");
  }

  const opml = parsed.opml as Record<string, unknown> | undefined;
  const body = opml?.body as Record<string, unknown> | undefined;
  if (!body) {
    throw new ValidationError("Invalid OPML document: missing <opml><body>");
  }

  const sources: OpmlOutlineSource[] = [];
  walkOutlines(asArray(body.outline), null, sources);
  return sources;
}

function renderSourceOutline(source: Source, indent: string): string {
  const attrs: string[] = [
    `text="${escapeXmlAttr(source.title)}"`,
    `title="${escapeXmlAttr(source.title)}"`,
    `type="${source.kind === "html_scrape" ? "link" : "rss"}"`,
    `xmlUrl="${escapeXmlAttr(source.url)}"`,
  ];
  if (source.siteUrl) {
    attrs.push(`htmlUrl="${escapeXmlAttr(source.siteUrl)}"`);
  }
  attrs.push(`rssappKind="${escapeXmlAttr(source.kind)}"`);
  if (source.cssSelector) {
    attrs.push(`rssappCssSelector="${escapeXmlAttr(source.cssSelector)}"`);
  }
  return `${indent}<outline ${attrs.join(" ")} />`;
}

/**
 * Generates a clean OPML 2.0 export containing zero personal end-user information.
 */
export function exportOpml(folders: readonly Folder[], sources: readonly Source[]): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    "    <title>rss.app Subscriptions</title>",
    `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
    "  </head>",
    "  <body>",
  ];

  const byFolder = new Map<string | null, Source[]>();
  for (const source of sources) {
    const key = source.folderId;
    const list = byFolder.get(key) ?? [];
    list.push(source);
    byFolder.set(key, list);
  }

  for (const folder of folders) {
    const folderSources = byFolder.get(folder.id) ?? [];
    if (folderSources.length === 0) {
      continue;
    }
    const escaped = escapeXmlAttr(folder.name);
    lines.push(`    <outline text="${escaped}" title="${escaped}">`);
    for (const source of folderSources) {
      lines.push(renderSourceOutline(source, "      "));
    }
    lines.push("    </outline>");
  }

  for (const source of byFolder.get(null) ?? []) {
    lines.push(renderSourceOutline(source, "    "));
  }

  lines.push("  </body>", "</opml>");
  return `${lines.join("\n")}\n`;
}
