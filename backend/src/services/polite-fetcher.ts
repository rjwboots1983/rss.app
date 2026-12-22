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

interface RedirectResponse {
  finalUrl: string;
  response: Response;
  clearTimer: () => void;
}

const DEFAULT_ACCEPT =
  "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, text/html;q=0.9, */*;q=0.5";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

async function cancelBodySafely(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Best-effort cleanup for unused response streams.
  }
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
 * - enforces per-host request spacing (race-safe under concurrent fetches)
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
    // Reserve the next slot synchronously before awaiting so concurrent requests
    // to the same host (e.g., proxied article images) space out cleanly.
    const now = Date.now();
    const prev = this.lastHostFetchAt.get(hostname) ?? 0;
    const scheduledAt = Math.max(now, prev + this.minHostDelayMs);
    this.lastHostFetchAt.set(hostname, scheduledAt);
    const waitMs = scheduledAt - now;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  /**
   * Executes a single SSRF-validated HTTP request following redirects manually.
   * Caller is responsible for invoking `clearTimer()` after reading or canceling the body.
   */
  private async sendWithRedirects(
    url: string,
    method: "GET" | "HEAD",
    options: FetchRequestOptions,
  ): Promise<RedirectResponse> {
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    let currentUrl = url;

    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      const parsed = await this.assertSafeTarget(currentUrl);
      await this.waitForHostSlot(parsed.hostname.toLowerCase());

      const headers = new Headers({
        "User-Agent": this.userAgent,
        Accept: options.accept ?? DEFAULT_ACCEPT,
        DNT: "1",
      });

      if (hop === 0 && method === "GET") {
        if (options.etag) {
          headers.set("If-None-Match", options.etag);
        }
        if (options.lastModified) {
          headers.set("If-Modified-Since", options.lastModified);
        }
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const clearTimer = () => clearTimeout(timer);

      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          method,
          headers,
          redirect: "manual",
          credentials: "omit",
          signal: controller.signal,
        });
      } catch (err) {
        clearTimer();
        if (isAbortError(err)) {
          throw new UpstreamFetchError(`Request timed out after ${timeoutMs}ms`, {
            url: currentUrl,
          });
        }
        throw new UpstreamFetchError(
          `Network error fetching '${currentUrl}': ${err instanceof Error ? err.message : String(err)}`,
          { url: currentUrl },
        );
      }

      if (REDIRECT_STATUSES.has(response.status)) {
        try {
          await cancelBodySafely(response);
          const location = response.headers.get("location");
          if (!location) {
            throw new UpstreamFetchError(`Redirect (${response.status}) missing Location header`, {
              url: currentUrl,
            });
          }
          currentUrl = new URL(location, currentUrl).toString();
        } finally {
          clearTimer();
        }
        continue;
      }

      return { finalUrl: currentUrl, response, clearTimer };
    }

    throw new UpstreamFetchError(`Exceeded maximum redirects (${this.maxRedirects})`, { url });
  }

  async fetchResource(url: string, options: FetchRequestOptions = {}): Promise<FetchResult> {
    const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const { finalUrl, response, clearTimer } = await this.sendWithRedirects(url, "GET", options);

    try {
      if (response.status === 304) {
        await cancelBodySafely(response);
        return {
          notModified: true,
          status: 304,
          finalUrl,
          contentType: response.headers.get("content-type") ?? "",
          etag: response.headers.get("etag") ?? options.etag ?? null,
          lastModified: response.headers.get("last-modified") ?? options.lastModified ?? null,
          body: new Uint8Array(0),
        };
      }

      if (!response.ok) {
        await cancelBodySafely(response);
        throw new UpstreamFetchError(`Upstream returned HTTP ${response.status}`, {
          url: finalUrl,
          status: response.status,
        });
      }

      let body: Uint8Array;
      try {
        body = await readBodyWithLimit(response, maxBytes);
      } catch (err) {
        if (err instanceof UpstreamFetchError) {
          throw err;
        }
        if (isAbortError(err)) {
          throw new UpstreamFetchError(`Request timed out after ${timeoutMs}ms`, {
            url: finalUrl,
          });
        }
        throw new UpstreamFetchError(
          `Error reading response from '${finalUrl}': ${err instanceof Error ? err.message : String(err)}`,
          { url: finalUrl },
        );
      }

      return {
        notModified: false,
        status: response.status,
        finalUrl,
        contentType: response.headers.get("content-type") ?? "",
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
        body,
      };
    } finally {
      clearTimer();
    }
  }

  async fetchHeaders(
    url: string,
    options: Pick<FetchRequestOptions, "accept" | "timeoutMs"> = {},
  ): Promise<{ status: number; finalUrl: string; headers: Headers }> {
    const probe = async (method: "HEAD" | "GET") => {
      const { finalUrl, response, clearTimer } = await this.sendWithRedirects(url, method, {
        accept: options.accept ?? "text/html, application/xhtml+xml;q=0.9, */*;q=0.5",
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      });
      try {
        await cancelBodySafely(response);
        return { status: response.status, finalUrl, headers: response.headers };
      } finally {
        clearTimer();
      }
    };

    const headRes = await probe("HEAD");
    if (headRes.status === 405 || headRes.status === 501) {
      return probe("GET");
    }
    return headRes;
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
