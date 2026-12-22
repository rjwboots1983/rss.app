import { describe, expect, test } from "bun:test";
import { SsrfBlockedError, UpstreamFetchError } from "../../src/domain/errors.ts";
import { createMediaUrlSigner } from "../../src/services/media-signer.ts";
import { PoliteFetcher } from "../../src/services/polite-fetcher.ts";

describe("PoliteFetcher & MediaUrlSigner", () => {
  test("blocks DNS rebinding to RFC1918 private IP", async () => {
    const fetcher = new PoliteFetcher({
      minHostDelayMs: 0,
      dnsLookup: async () => ["10.0.0.42"],
      fetchImpl: async () => new Response("should never be called"),
    });

    await expect(fetcher.fetchText("https://rebind.example.com/rss")).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
  });

  test("blocks HTTP 302 redirect targeting localhost", async () => {
    const fetcher = new PoliteFetcher({
      minHostDelayMs: 0,
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (url) => {
        if (url === "https://public.example.com/start") {
          return new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1:3000/api/v1/health" },
          });
        }
        return new Response("secret");
      },
    });

    await expect(fetcher.fetchText("https://public.example.com/start")).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
  });

  test("sends conditional GET headers and returns notModified on HTTP 304", async () => {
    let capturedHeaders: Headers | undefined;
    const fetcher = new PoliteFetcher({
      minHostDelayMs: 0,
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (_url, init) => {
        capturedHeaders = new Headers(init.headers);
        return new Response(null, {
          status: 304,
          headers: { etag: '"v2"' },
        });
      },
    });

    const result = await fetcher.fetchText("https://blog.example.com/feed.xml", {
      etag: '"v1"',
      lastModified: "Tue, 10 Nov 2026 09:00:00 GMT",
    });

    expect(result.notModified).toBe(true);
    expect(result.etag).toBe('"v2"');
    expect(capturedHeaders?.get("if-none-match")).toBe('"v1"');
    expect(capturedHeaders?.get("if-modified-since")).toBe("Tue, 10 Nov 2026 09:00:00 GMT");
    expect(capturedHeaders?.get("cookie")).toBeNull();
  });

  test("rejects oversized upstream payloads", async () => {
    const fetcher = new PoliteFetcher({
      minHostDelayMs: 0,
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async () => new Response("a".repeat(2048), { status: 200 }),
    });

    await expect(
      fetcher.fetchResource("https://blog.example.com/huge", { maxBytes: 512 }),
    ).rejects.toBeInstanceOf(UpstreamFetchError);
  });

  test("MediaUrlSigner signs, verifies, and re-signs HTML proxy URLs across secret rotations", () => {
    const oldSigner = createMediaUrlSigner("secret-process-1");
    const newSigner = createMediaUrlSigner("secret-process-2");
    const url = "https://images.example.org/photo.jpg?size=large";
    const sig = oldSigner.sign(url);

    expect(oldSigner.verify(url, sig)).toBe(true);
    expect(oldSigner.verify("https://images.example.org/other.jpg", sig)).toBe(false);
    expect(oldSigner.verify(url, "tampered")).toBe(false);

    const storedHtml = `<figure><img src="${oldSigner.buildProxyPath(url).replaceAll("&", "&amp;")}" alt="Photo" /></figure>`;
    const resigned = newSigner.resignHtmlProxyUrls(storedHtml);
    expect(resigned).toContain(newSigner.sign(url));
    expect(resigned).not.toContain(oldSigner.sign(url));
  });

  test("spaces out concurrent requests targeting the same host", async () => {
    const startedAt: number[] = [];
    const fetcher = new PoliteFetcher({
      minHostDelayMs: 40,
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async () => {
        startedAt.push(Date.now());
        return new Response("ok", { status: 200 });
      },
    });

    await Promise.all([
      fetcher.fetchText("https://cdn.example.com/a"),
      fetcher.fetchText("https://cdn.example.com/b"),
    ]);

    expect(startedAt).toHaveLength(2);
    const gap = (startedAt[1] ?? 0) - (startedAt[0] ?? 0);
    expect(gap).toBeGreaterThanOrEqual(30);
  });

  test("wraps aborted streaming body reads in UpstreamFetchError", async () => {
    const fetcher = new PoliteFetcher({
      minHostDelayMs: 0,
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (_url, init) => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            init.signal?.addEventListener("abort", () => {
              const abortErr = new Error("Aborted");
              abortErr.name = "AbortError";
              controller.error(abortErr);
            });
          },
        });
        return new Response(stream, { status: 200 });
      },
    });

    await expect(
      fetcher.fetchText("https://slow.example.com/feed", { timeoutMs: 25 }),
    ).rejects.toBeInstanceOf(UpstreamFetchError);
  });

  test("fetchHeaders falls back from HTTP 405 HEAD to GET cleanly", async () => {
    const methods: string[] = [];
    const fetcher = new PoliteFetcher({
      minHostDelayMs: 0,
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (_url, init) => {
        const method = init.method ?? "GET";
        methods.push(method);
        if (method === "HEAD") {
          return new Response(null, { status: 405 });
        }
        return new Response("<html></html>", {
          status: 200,
          headers: { "x-frame-options": "SAMEORIGIN" },
        });
      },
    });

    const probe = await fetcher.fetchHeaders("https://strict.example.com/post");
    expect(methods).toEqual(["HEAD", "GET"]);
    expect(probe.status).toBe(200);
    expect(probe.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  });
});
