import { describe, expect, test } from "bun:test";
import { assertSafeHostname, isBlockedIpAddress } from "../../src/domain/ssrf.ts";

describe("SSRF guard policy", () => {
  test("blocks private, loopback, link-local, CGNAT, and cloud metadata IPv4 addresses", () => {
    const blocked = [
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip)).toBe(true);
    }
  });

  test("allows public IPv4 and IPv6 addresses", () => {
    const allowed = ["93.184.216.34", "1.1.1.1", "8.8.8.8", "2606:2800:220:1:248:1893:25c8:1946"];
    for (const ip of allowed) {
      expect(isBlockedIpAddress(ip)).toBe(false);
    }
  });

  test("blocks private IPv6 and IPv4-mapped IPv6 addresses", () => {
    const blocked = [
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip)).toBe(true);
    }
  });

  test("assertSafeHostname blocks localhost, .local, .internal, and literal private IPs", () => {
    const dangerous = [
      "http://localhost:3000/secret",
      "http://127.0.0.1/admin",
      "http://[::1]:8080/",
      "http://printer.local/status",
      "http://metadata.google.internal/computeMetadata/v1/",
      "ftp://example.com/feed.xml",
    ];
    for (const url of dangerous) {
      expect(() => assertSafeHostname(url)).toThrow();
    }
  });

  test("assertSafeHostname allows normal public http(s) URLs", () => {
    const parsed = assertSafeHostname("https://news.ycombinator.com/rss");
    expect(parsed.hostname).toBe("news.ycombinator.com");
  });
});
