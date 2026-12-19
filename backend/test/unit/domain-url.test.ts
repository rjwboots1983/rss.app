import { describe, expect, test } from "bun:test";
import { computeStableGuid, normalizeExternalUrl } from "../../src/domain/url.ts";

describe("normalizeExternalUrl", () => {
  test("strips UTM and known tracking query parameters while keeping meaningful query params", () => {
    const cleaned = normalizeExternalUrl(
      "https://example.com/articles/42?utm_source=rss&page=2&fbclid=abc123&gclid=xyz&sort=asc#comments",
    );
    expect(cleaned).toBe("https://example.com/articles/42?page=2&sort=asc");
  });

  test("resolves relative URLs against baseUrl and removes trailing slash on non-root path", () => {
    const cleaned = normalizeExternalUrl(
      "../posts/hello-world/",
      "https://blog.example.org/news/index.html",
    );
    expect(cleaned).toBe("https://blog.example.org/posts/hello-world");
  });

  test("rejects non-http(s) protocols and embedded credentials", () => {
    expect(() => normalizeExternalUrl("javascript:alert(1)")).toThrow();
    expect(() => normalizeExternalUrl("file:///etc/passwd")).toThrow();
    expect(() => normalizeExternalUrl("https://user:pass@example.com/feed.xml")).toThrow();
  });

  test("computeStableGuid produces deterministic hashes per source", () => {
    const a = computeStableGuid("src-1", null, "https://example.com/a");
    const b = computeStableGuid("src-1", null, "https://example.com/a");
    const c = computeStableGuid("src-2", null, "https://example.com/a");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
