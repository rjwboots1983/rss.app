import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseFeedOrThrow, tryParseFeed } from "../../src/parser/feed-parser.ts";
import { discoverFeedsFromHtml } from "../../src/parser/html-discovery.ts";
import { scrapeHtmlIndexPage } from "../../src/parser/html-scraper.ts";
import { exportOpml, parseOpml } from "../../src/parser/opml.ts";
import { extractReadableArticle } from "../../src/parser/readability.ts";
import { createMediaUrlSigner } from "../../src/services/media-signer.ts";

const FIXTURES = resolve(import.meta.dir, "../fixtures");
const readFixture = (name: string) => readFileSync(resolve(FIXTURES, name), "utf8");

describe("Feed, Non-RSS, Readability, Sanitizer, and OPML parsers", () => {
  const signer = createMediaUrlSigner("test-ephemeral-secret");

  test("parses messy RSS 2.0, strips scripts/iframes/trackers/srcset, and rewrites images through proxy", () => {
    const xml = readFixture("messy-rss.xml");
    const parsed = parseFeedOrThrow(xml, {
      feedUrl: "https://eng.example.org/rss.xml",
      rewriteImageUrl: signer.buildProxyPath,
    });

    expect(parsed.kind).toBe("rss");
    expect(parsed.title).toBe("Messy Engineering Blog");
    expect(parsed.items).toHaveLength(2);

    const first = parsed.items[0];
    expect(first?.title).toBe("Deep Dive & Security Notes");
    expect(first?.url).toBe("https://eng.example.org/posts/deep-dive/?ref=home");
    expect(first?.author).toBe("Ada");
    expect(first?.publishedAt).toBe("2026-11-10T09:30:00.000Z");

    const html = first?.contentHtml ?? "";
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("srcset");
    expect(html).not.toContain("pixel.gif");
    expect(html).not.toContain("feedburner.com");
    expect(html).toContain("/api/v1/media/proxy?");
    expect(html).toContain("https://eng.example.org/docs/guide?topic=tls");
    expect(html).toContain('rel="noopener noreferrer nofollow"');

    const second = parsed.items[1];
    expect(second?.publishedAt).toBeNull();
    expect(second?.summary).toBe("Plain text description only.");
  });

  test("parses single-entry Atom 1.0 feed cleanly", () => {
    const xml = readFixture("single-entry-atom.xml");
    const parsed = parseFeedOrThrow(xml, {
      feedUrl: "https://kernel.example.net/atom.xml",
    });

    expect(parsed.kind).toBe("atom");
    expect(parsed.siteUrl).toBe("https://kernel.example.net/");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.url).toBe("https://kernel.example.net/entries/scheduler");
    expect(parsed.items[0]?.author).toBe("Systems Desk");
  });

  test("parses JSON Feed 1.1 and rewrites relative images", () => {
    const raw = readFixture("sample-json-feed.json");
    const parsed = parseFeedOrThrow(raw, {
      feedUrl: "https://dispatch.example.io/feed.json",
      rewriteImageUrl: signer.buildProxyPath,
    });

    expect(parsed.kind).toBe("json_feed");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.url).toBe("https://dispatch.example.io/issues/7");
    expect(parsed.items[0]?.contentHtml).toContain("/api/v1/media/proxy?");

    // Arbitrary JSON API responses with an `items` array must not be mistaken for a JSON Feed
    expect(
      tryParseFeed('{"items":[{"id":"1","title":"Not a feed"}]}', {
        feedUrl: "https://api.example.io/items",
      }),
    ).toBeNull();
  });

  test("rejects HTML pages in tryParseFeed and discovers alternate feeds from HTML", () => {
    const html = readFixture("non-rss-index.html");
    expect(tryParseFeed(html, { feedUrl: "https://journal.example.com/" })).toBeNull();

    const discovery = discoverFeedsFromHtml(html, "https://journal.example.com/");
    expect(discovery.pageTitle).toBe("Independent Journal");
    expect(discovery.discoveredFeeds).toEqual([
      { title: "Journal RSS", url: "https://journal.example.com/rss.xml", kind: "rss" },
      { title: "Journal Atom", url: "https://journal.example.com/atom.xml", kind: "atom" },
    ]);
  });

  test("scrapes non-RSS HTML index via heuristics and via custom CSS selector", () => {
    const html = readFixture("non-rss-index.html");

    const heuristic = scrapeHtmlIndexPage(html, "https://journal.example.com/");
    expect(heuristic.items).toHaveLength(2);
    expect(heuristic.items[0]?.title).toBe("Reading the Web Without RSS Feeds");
    expect(heuristic.items[0]?.url).toBe("https://journal.example.com/2026/11/web-without-feeds");
    expect(heuristic.items[0]?.publishedAt).toBe("2026-11-15T14:00:00.000Z");
    expect(heuristic.items[0]?.summary).toContain("clean HTML");

    const custom = scrapeHtmlIndexPage(
      html,
      "https://journal.example.com/",
      ".custom-picks a.pick-link",
    );
    expect(custom.items).toHaveLength(1);
    expect(custom.items[0]?.url).toBe("https://journal.example.com/special/deep-cut");
    expect(custom.usedSelector).toBe(".custom-picks a.pick-link");
  });

  test("scrapes modern SPA/Next.js card-wrapped anchors without <article> or <h2> tags and splits title from description", () => {
    const html = readFixture("modern-card-news.html");
    const scraped = scrapeHtmlIndexPage(html, "https://broadcaster.example.nl/");

    expect(scraped.items).toHaveLength(2);
    expect(scraped.items[0]?.title).toBe(
      "Inlichtingendiensten melden nieuw onderzoek naar sabotage",
    );
    expect(scraped.items[1]?.title).toBe("Politie ontruimt drukbezocht kerstfeest uit voorzorg");
    expect(scraped.items[1]?.summary).toContain("Honderden bezoekers");
  });

  test("extracts full readable article via Readability, strips trackers/scripts, and proxies images", () => {
    const html = readFixture("full-article.html");
    const extracted = extractReadableArticle(html, {
      articleUrl: "https://journal.example.com/2026/11/privacy-proxies",
      rewriteImageUrl: signer.buildProxyPath,
    });

    expect(extracted.title).toContain("Why Image Proxies Matter");
    expect(extracted.contentHtml).toContain("HMAC-signed local endpoint");
    expect(extracted.contentHtml).toContain("/api/v1/media/proxy?");
    expect(extracted.contentHtml).not.toContain("doubleclick");
    expect(extracted.contentHtml).not.toContain("evilTracker");
    expect(extracted.contentHtml).not.toContain("<script");
  });

  test("round-trips OPML 2.0 with folders, uncategorized feeds, and html_scrape selectors", () => {
    const xml = exportOpml(
      [
        {
          id: "f1",
          name: "Engineering",
          unreadCount: 0,
          sourceCount: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      [
        {
          id: "s1",
          title: "Messy Blog",
          url: "https://eng.example.org/rss.xml",
          siteUrl: "https://eng.example.org",
          kind: "rss",
          folderId: "f1",
          cssSelector: null,
          etag: null,
          lastModified: null,
          healthStatus: "healthy",
          consecutiveFailures: 0,
          lastError: null,
          lastFetchedAt: null,
          unreadCount: 0,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "s2",
          title: "No-RSS Journal",
          url: "https://journal.example.com",
          siteUrl: "https://journal.example.com",
          kind: "html_scrape",
          folderId: null,
          cssSelector: "article h2 a",
          etag: null,
          lastModified: null,
          healthStatus: "healthy",
          consecutiveFailures: 0,
          lastError: null,
          lastFetchedAt: null,
          unreadCount: 0,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    );

    expect(xml).toContain('<opml version="2.0">');
    expect(xml).not.toContain("ownerEmail");

    const parsed = parseOpml(xml);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      title: "Messy Blog",
      url: "https://eng.example.org/rss.xml",
      folderName: "Engineering",
      kind: "rss",
    });
    expect(parsed[1]).toMatchObject({
      title: "No-RSS Journal",
      url: "https://journal.example.com/",
      folderName: null,
      kind: "html_scrape",
      cssSelector: "article h2 a",
    });
  });
});
