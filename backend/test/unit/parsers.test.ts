import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseFeedOrThrow, tryParseFeed } from "../../src/parser/feed-parser.ts";
import { discoverFeedsFromHtml } from "../../src/parser/html-discovery.ts";
import { scrapeHtmlIndexPage } from "../../src/parser/html-scraper.ts";
import { pickBestSrcsetUrl } from "../../src/parser/image-resolver.ts";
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
    // Leading duplicate H1 matching the extracted title should not be repeated inside body
    expect(extracted.contentHtml).not.toContain("<h1>Why Image Proxies Matter for Readers</h1>");
  });

  test("recovers lazy-loaded images, <picture><source>, <noscript> fallbacks, and og:image hero", () => {
    const lazyHtml = `<!doctype html>
      <html>
        <head>
          <title>Modern Lazy News Article</title>
          <meta property="og:image" content="https://cdn.news.example/hero-og.jpg" />
          <meta property="og:image:alt" content="Hero lead photo" />
        </head>
        <body>
          <article>
            <h1>Modern Lazy News Article</h1>
            <p>First long paragraph describing modern web publishing patterns and lazy image loading across newsrooms worldwide.</p>
            <figure>
              <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/photos/main-story.jpg" alt="Main photo" width="1200" height="800" />
              <noscript><img src="https://news.example/photos/main-story.jpg" alt="Main photo" /></noscript>
              <figcaption>Photographed on location.</figcaption>
            </figure>
            <picture>
              <source srcset="https://cdn.news.example/pic-400.webp 400w, https://cdn.news.example/pic-1200.webp 1200w" type="image/webp" />
              <img alt="Picture fallback" />
            </picture>
            <p>Second detailed paragraph with enough editorial substance for Mozilla Readability to classify this cleanly as the primary article body.</p>
          </article>
        </body>
      </html>`;

    const extracted = extractReadableArticle(lazyHtml, {
      articleUrl: "https://news.example/stories/lazy-images",
      rewriteImageUrl: signer.buildProxyPath,
    });

    expect(extracted.contentHtml).toContain(
      encodeURIComponent("https://news.example/photos/main-story.jpg"),
    );
    expect(extracted.contentHtml).toContain(
      encodeURIComponent("https://cdn.news.example/pic-1200.webp"),
    );
    expect(extracted.contentHtml).toContain("<figcaption>Photographed on location.</figcaption>");
    expect(extracted.contentHtml).not.toContain("data:image/gif");
    // Duplicate noscript img pointing to the same URL must be deduplicated
    const matches = extracted.contentHtml.match(/main-story\.jpg/g) ?? [];
    expect(matches).toHaveLength(1);

    // When article body has no inline images at all, og:image hero should be prepended
    const textOnlyHtml = `<!doctype html>
      <html>
        <head>
          <title>Breaking Update</title>
          <meta property="og:image" content="https://cdn.news.example/hero-og.jpg" />
          <meta property="og:image:alt" content="Hero lead photo" />
        </head>
        <body>
          <main>
            <h1>Breaking Update</h1>
            <p>Short breaking report with enough context to be readable even when the site places its lead photo outside the main text container.</p>
          </main>
        </body>
      </html>`;

    const withHero = extractReadableArticle(textOnlyHtml, {
      articleUrl: "https://news.example/stories/breaking",
      rewriteImageUrl: signer.buildProxyPath,
    });
    expect(withHero.contentHtml).toContain(
      encodeURIComponent("https://cdn.news.example/hero-og.jpg"),
    );
    expect(withHero.contentHtml).toContain('alt="Hero lead photo"');
  });

  test("extracts RSS media:content / enclosure images when item body has no inline images", () => {
    const rssWithMedia = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
        <channel>
          <title>Photo Wire</title>
          <link>https://wire.example.org/</link>
          <item>
            <title>Satellite Launch</title>
            <link>https://wire.example.org/posts/launch</link>
            <guid>launch-1</guid>
            <description>Brief dispatch from the launch pad.</description>
            <media:content url="https://cdn.wire.example.org/launch.jpg" medium="image" />
          </item>
        </channel>
      </rss>`;

    const parsed = parseFeedOrThrow(rssWithMedia, {
      feedUrl: "https://wire.example.org/rss.xml",
      rewriteImageUrl: signer.buildProxyPath,
    });

    expect(parsed.items[0]?.contentHtml).toContain("/api/v1/media/proxy?");
    expect(parsed.items[0]?.contentHtml).toContain(
      encodeURIComponent("https://cdn.wire.example.org/launch.jpg"),
    );
  });

  test("parses srcset with relative filenames, tight commas, and CDN comma transforms", () => {
    expect(
      pickBestSrcsetUrl(
        "photo-400.jpg 400w,photo-1200.jpg 1200w, photo-3000.jpg 3000w",
        "https://news.example/gallery/post",
      ),
    ).toBe("https://news.example/gallery/photo-1200.jpg");

    expect(
      pickBestSrcsetUrl(
        "https://cdn.example.com/c_fill,w_600,q_auto/pic.webp 600w, https://cdn.example.com/c_fill,w_1400,q_auto/pic.webp 1400w",
        "https://news.example/",
      ),
    ).toBe("https://cdn.example.com/c_fill,w_1400,q_auto/pic.webp");
  });

  test("prefers in-DOM lead <figure> with caption over og:image when Readability omits lead media", () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>Lead Figure Story</title>
          <meta property="og:image" content="https://cdn.news.example/generic-og-card.png" />
        </head>
        <body>
          <main>
            <figure>
              <img data-src="https://cdn.news.example/editorial-lead.jpg" alt="Editorial shot" />
              <figcaption>Captured at sunrise.</figcaption>
            </figure>
            <article>
              <h1>Lead Figure Story</h1>
              <p>A concise story paragraph with sufficient editorial prose for extraction while its lead figure sits right above the article element.</p>
            </article>
          </main>
        </body>
      </html>`;

    const extracted = extractReadableArticle(html, {
      articleUrl: "https://news.example/stories/lead-figure",
      rewriteImageUrl: signer.buildProxyPath,
    });

    expect(extracted.contentHtml).toContain(
      encodeURIComponent("https://cdn.news.example/editorial-lead.jpg"),
    );
    expect(extracted.contentHtml).toContain("<figcaption>Captured at sunrise.</figcaption>");
  });

  test("explains clearly when a publisher redirects to a cookie/privacy consent wall", () => {
    const consentHtml =
      "<!doctype html><html><head><title>Consent</title></head><body><script>initConsent()</script></body></html>";

    expect(() =>
      extractReadableArticle(consentHtml, {
        articleUrl: "https://myprivacy.dpgmedia.nl/consent?siteKey=abc",
      }),
    ).toThrow(/cookie\/privacy consent wall \(myprivacy\.dpgmedia\.nl\)/);
  });

  test("prepends og:image hero when extracted body only contains a small author avatar", () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>Rocket Landing Milestone</title>
          <meta property="og:image" content="https://cdn.news.example/starship-hero.jpg" />
          <meta property="og:image:alt" content="Starship landing" />
        </head>
        <body>
          <article>
            <h1>Rocket Landing Milestone</h1>
            <p class="byline">Jane Reporter</p>
            <img src="https://cdn.news.example/m/abc_sqr128/avatar.jpg" alt="Author portrait" />
            <p>The spacecraft completed its orbital test flight and returned safely to the launch tower after twenty-two hours in space.</p>
            <p>Engineers confirmed both stages landed intact for reuse on upcoming missions.</p>
          </article>
        </body>
      </html>`;

    const extracted = extractReadableArticle(html, {
      articleUrl: "https://news.example/tech/rocket-landing",
      rewriteImageUrl: signer.buildProxyPath,
    });

    expect(extracted.contentHtml).toContain(
      encodeURIComponent("https://cdn.news.example/starship-hero.jpg"),
    );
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
