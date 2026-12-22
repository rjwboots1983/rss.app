import { isIP } from "node:net";
import { SsrfBlockedError } from "./errors.ts";
import {
  type Ipv4Cidr,
  buildIpv4Cidr,
  expandIpv6,
  extractMappedIpv4FromIpv6,
  ipv4MatchesAnyCidr,
  parseIpv4ToInt,
} from "./ip.ts";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "broadcasthost",
  "metadata.google.internal",
  "metadata",
]);

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

const BLOCKED_IPV4_CIDRS: readonly Ipv4Cidr[] = [
  buildIpv4Cidr("0.0.0.0", 8), // Current network
  buildIpv4Cidr("10.0.0.0", 8), // RFC1918 private
  buildIpv4Cidr("100.64.0.0", 10), // Carrier-grade NAT (RFC6598)
  buildIpv4Cidr("127.0.0.0", 8), // Loopback
  buildIpv4Cidr("169.254.0.0", 16), // Link-local / cloud metadata
  buildIpv4Cidr("172.16.0.0", 12), // RFC1918 private
  buildIpv4Cidr("192.0.0.0", 24), // IETF protocol assignments
  buildIpv4Cidr("192.0.2.0", 24), // TEST-NET-1
  buildIpv4Cidr("192.168.0.0", 16), // RFC1918 private
  buildIpv4Cidr("198.18.0.0", 15), // Benchmarking
  buildIpv4Cidr("198.51.100.0", 24), // TEST-NET-2
  buildIpv4Cidr("203.0.113.0", 24), // TEST-NET-3
  buildIpv4Cidr("224.0.0.0", 4), // Multicast
  buildIpv4Cidr("240.0.0.0", 4), // Reserved / broadcast
];

export function isBlockedIpv4(ip: string): boolean {
  const ipInt = parseIpv4ToInt(ip);
  if (ipInt === null) {
    return true;
  }

  return ipv4MatchesAnyCidr(ipInt, BLOCKED_IPV4_CIDRS);
}

export function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) {
    return true;
  }

  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;
  const g5 = groups[5] ?? 0;
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;

  // :: unspecified or ::1 loopback
  const allZeroPrefix =
    g0 === 0 &&
    g1 === 0 &&
    (groups[2] ?? 0) === 0 &&
    (groups[3] ?? 0) === 0 &&
    (groups[4] ?? 0) === 0 &&
    g5 === 0 &&
    g6 === 0;
  if (allZeroPrefix && (g7 === 0 || g7 === 1)) {
    return true;
  }

  // ::ffff:0:0/96 IPv4-mapped IPv6
  const mappedV4 = extractMappedIpv4FromIpv6(groups);
  if (mappedV4) {
    return isBlockedIpv4(mappedV4);
  }

  // fc00::/7 Unique local address
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 Link-local
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }

  // ff00::/8 Multicast
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  // 2001:db8::/32 Documentation
  if (g0 === 0x2001 && g1 === 0x0db8) {
    return true;
  }

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "");
  const version = isIP(clean);
  if (version === 4) {
    return isBlockedIpv4(clean);
  }
  if (version === 6) {
    return isBlockedIpv6(clean);
  }
  return true;
}

/**
 * Pure hostname & literal-IP check performed before DNS resolution.
 * Full SSRF protection pairs this with DNS resolution in PoliteFetcher.
 */
export function assertSafeHostname(urlString: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new SsrfBlockedError("Malformed URL", urlString);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfBlockedError(`Disallowed protocol ${parsed.protocol}`, urlString);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError("Embedded URL credentials are not allowed", urlString);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    throw new SsrfBlockedError("Missing hostname", urlString);
  }

  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new SsrfBlockedError(`Hostname '${host}' is private or local`, urlString);
  }

  const ipVersion = isIP(host);
  if (ipVersion !== 0 && isBlockedIpAddress(host)) {
    throw new SsrfBlockedError(`IP address '${host}' is private or reserved`, urlString);
  }

  return parsed;
}
