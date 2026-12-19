import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { SsrfBlockedError, UpstreamFetchError } from "../domain/errors.ts";
import { assertSafeHostname, isBlockedIpAddress } from "../domain/ssrf.ts";

export type DnsLookupFn = (hostname: string) => Promise<string[]>;
export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export interface PoliteFetcherOptions {
  dnsLookup?: DnsLookupFn;
  fetchImpl?: FetchFn;
  allowLocalUpstreamForTests?: boolean;
  minHostDelayMs?: number;
  defaultTimeoutMs?: number;
  maxRedirects?: number;
  userAgent?: string;
}

export interface FetchRequestOptions {
  etag?: string | null;
  lastModified?: string | null;
  accept?: string;
  maxBytes?: number;
  timeoutMs?: number;
}

export interface FetchResult {
  notModified: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  etag: string | null;
  lastModified: string | null;
  body: Uint8Array;
}

async function defaultDnsLookup(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declared = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new UpstreamFetchError(`Upstream response exceeds limit of ${maxBytes} bytes`);
    }
  }

  if (!response.body) {
    return new Uint8Array(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new UpstreamFetchError(`Upstream response exceeded maximum size (${maxBytes} bytes)`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/**
 * Privacy-preserving, SSRF-hardened HTTP fetcher:
 * - validates hostname & DNS resolution on every request and every redirect hop
 * - enforces per-host request spacing
 * - sends anonymous headers (no cookies, no referrer, generic UA)
 * - supports ETag / Last-Modified conditional GET
 * - enforces strict response size & timeout caps
 */
export class PoliteFetcher {
  private readonly dnsLookup: DnsLookupFn;
  private readonly fetchImpl: FetchFn;
  private readonly allowLocalUpstreamForTests: boolean;
  private readonly minHostDelayMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly maxRedirects: number;
  private readonly userAgent: string;
  private readonly lastHostFetchAt = new Map<string, number>();

  constructor(options: PoliteFetcherOptions = {}) {
    this.dnsLookup = options.dnsLookup ?? defaultDnsLookup;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.allowLocalUpstreamForTests = options.allowLocalUpstreamForTests ?? false;
    this.minHostDelayMs = options.minHostDelayMs ?? 300;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 12_000;
    this.maxRedirects = options.maxRedirects ?? 5;
    this.userAgent = options.userAgent ?? "rss.app-local-reader/1.0 (+localhost)";
  }

  private async assertSafeTarget(urlString: string): Promise<URL> {
    if (this.allowLocalUpstreamForTests) {
      return new URL(urlString);
    }

    const parsed = assertSafeHostname(urlString);
    const host = parsed.hostname.replace(/^\[|\]$/g, "");

    if (isIP(host) === 0) {
      let addresses: string[];
      try {
        addresses = await this.dnsLookup(host);
      } catch {
        throw new UpstreamFetchError(`DNS resolution failed for '${host}'`, { host });
      }
      if (addresses.length === 0) {
        throw new UpstreamFetchError(`No DNS records found for '${host}'`, { host });
      }
      for (const addr of addresses) {
        if (isBlockedIpAddress(addr)) {
          throw new SsrfBlockedError(
            `Hostname '${host}' resolved to private/reserved IP '${addr}'`,
            urlString,
          );
        }
      }
    }

    return parsed;
  }

  private async waitForHostSlot(hostname: string): Promise<void> {
    if (this.minHostDelayMs <= 0) {
      return;
    }
    const now = Date.now();
    const prev = this.lastHostFetchAt.get(hostname) ?? 0;
    const waitMs = prev + this.minHostDelayMs - now;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    this.lastHostFetchAt.set(hostname, Date.now());
  }

  async fetchResource(url: string, options: FetchRequestOptions = {}): Promise<FetchResult> {
    const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;

    let currentUrl = url;
    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      const parsed = await this.assertSafeTarget(currentUrl);
      await this.waitForHostSlot(parsed.hostname.toLowerCase());

      const headers = new Headers({
        "User-Agent": this.userAgent,
        Accept:
          options.accept ??
          "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, text/html;q=0.9, */*;q=0.5",
        DNT: "1",
      });

      if (hop === 0) {
        if (options.etag) {
          headers.set("If-None-Match", options.etag);
        }
        if (options.lastModified) {
          headers.set("If-Modified-Since", options.lastModified);
        }
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          method: "GET",
          headers,
          redirect: "manual",
          credentials: "omit",
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof Error && err.name === "AbortError") {
          throw new UpstreamFetchError(`Request timed out after ${timeoutMs}ms`, {
            url: currentUrl,
          });
        }
        throw new UpstreamFetchError(
          `Network error fetching '${currentUrl}': ${err instanceof Error ? err.message : String(err)}`,
          { url: currentUrl },
        );
      }

      try {
        if (
          response.status === 301 ||
          response.status === 302 ||
          response.status === 303 ||
          response.status === 307 ||
          response.status === 308
        ) {
          const location = response.headers.get("location");
          if (!location) {
            throw new UpstreamFetchError(`Redirect (${response.status}) missing Location header`, {
              url: currentUrl,
            });
          }
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }

        if (response.status === 304) {
          return {
            notModified: true,
            status: 304,
            finalUrl: currentUrl,
            contentType: response.headers.get("content-type") ?? "",
            etag: response.headers.get("etag") ?? options.etag ?? null,
            lastModified: response.headers.get("last-modified") ?? options.lastModified ?? null,
            body: new Uint8Array(0),
          };
        }

        if (!response.ok) {
          throw new UpstreamFetchError(`Upstream returned HTTP ${response.status}`, {
            url: currentUrl,
            status: response.status,
          });
        }

        const body = await readBodyWithLimit(response, maxBytes);
        return {
          notModified: false,
          status: response.status,
          finalUrl: currentUrl,
          contentType: response.headers.get("content-type") ?? "",
          etag: response.headers.get("etag"),
          lastModified: response.headers.get("last-modified"),
          body,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    throw new UpstreamFetchError(`Exceeded maximum redirects (${this.maxRedirects})`, { url });
  }

  async fetchText(
    url: string,
    options: FetchRequestOptions = {},
  ): Promise<Omit<FetchResult, "body"> & { text: string }> {
    const result = await this.fetchResource(url, options);
    const text = result.notModified
      ? ""
      : new TextDecoder("utf-8", { fatal: false }).decode(result.body);
    return {
      notModified: result.notModified,
      status: result.status,
      finalUrl: result.finalUrl,
      contentType: result.contentType,
      etag: result.etag,
      lastModified: result.lastModified,
      text,
    };
  }
}
