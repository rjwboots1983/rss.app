import { describe, expect, test } from "bun:test";
import {
  isAllowedBindHost,
  isAllowedLocalOrigin,
  isLocalNetworkIp,
} from "../../src/domain/local-network.ts";

describe("Local network IPv4 Class A/B/C policy", () => {
  test("allows loopback and RFC 1918 Class A, B, and C IPv4 addresses", () => {
    const allowed = [
      "127.0.0.1",
      "127.255.255.254",
      "::1",
      "::ffff:127.0.0.1",
      // Class A: 10.0.0.0/8
      "10.0.0.1",
      "10.42.100.5",
      "10.255.255.254",
      "::ffff:10.0.0.25",
      // Class B: 172.16.0.0/12
      "172.16.0.1",
      "172.20.10.2",
      "172.31.255.254",
      "::ffff:172.16.5.9",
      // Class C: 192.168.0.0/16
      "192.168.0.1",
      "192.168.1.50",
      "192.168.255.254",
      "::ffff:192.168.1.50",
    ];

    for (const ip of allowed) {
      expect(isLocalNetworkIp(ip)).toBe(true);
    }
  });

  test("blocks public, CGNAT, link-local, unspecified, and non-loopback IPv6 addresses", () => {
    const blocked = [
      "0.0.0.0",
      "8.8.8.8",
      "1.1.1.1",
      "93.184.216.34",
      "11.0.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "192.167.1.1",
      "192.169.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "::",
      "2606:2800:220:1:248:1893:25c8:1946",
      "::ffff:8.8.8.8",
      "fe80::1",
      "not-an-ip",
    ];

    for (const ip of blocked) {
      expect(isLocalNetworkIp(ip)).toBe(false);
    }
  });

  test("validates bind hosts and CORS origins for local network and Twingate aliases", () => {
    expect(isAllowedBindHost("0.0.0.0")).toBe(true);
    expect(isAllowedBindHost("127.0.0.1")).toBe(true);
    expect(isAllowedBindHost("10.0.0.5")).toBe(true);
    expect(isAllowedBindHost("172.16.0.10")).toBe(true);
    expect(isAllowedBindHost("192.168.1.20")).toBe(true);
    expect(isAllowedBindHost("8.8.8.8")).toBe(false);
    expect(isAllowedBindHost("example.com")).toBe(false);

    expect(isAllowedLocalOrigin("http://127.0.0.1:5173")).toBe(true);
    expect(isAllowedLocalOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedLocalOrigin("http://10.0.0.5:5173")).toBe(true);
    expect(isAllowedLocalOrigin("http://172.16.1.10:5173")).toBe(true);
    expect(isAllowedLocalOrigin("http://192.168.1.50:5173")).toBe(true);
    expect(isAllowedLocalOrigin("http://rss.internal:5173")).toBe(true);
    expect(isAllowedLocalOrigin("https://rss.home.arpa")).toBe(true);
    expect(isAllowedLocalOrigin("https://evil.example.com")).toBe(false);
    expect(isAllowedLocalOrigin("http://8.8.8.8:5173")).toBe(false);
  });
});
