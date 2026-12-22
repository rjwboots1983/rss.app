import { isIP } from "node:net";
import { SsrfBlockedError } from "./errors.ts";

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

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet < 0 || octet > 255) {
      return null;
    }
    result = ((result << 8) | octet) >>> 0;
  }
  return result;
}

interface Ipv4Cidr {
  network: number;
  mask: number;
}

function buildIpv4Cidr(network: string, prefixLen: number): Ipv4Cidr {
  const netInt = parseIpv4ToInt(network);
  if (netInt === null) {
    throw new Error(`Invalid static CIDR network: ${network}`);
  }
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return { network: (netInt & mask) >>> 0, mask };
}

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

  return BLOCKED_IPV4_CIDRS.some((cidr) => (ipInt & cidr.mask) >>> 0 === cidr.network);
}

function expandIpv6(ip: string): number[] | null {
  const normalized = ip.toLowerCase().split("%")[0] ?? "";
  // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1
  const v4MappedMatch = normalized.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  let working = normalized;
  if (v4MappedMatch) {
    const prefix = v4MappedMatch[1] ?? "";
    const v4 = v4MappedMatch[2] ?? "";
    const v4Int = parseIpv4ToInt(v4);
    if (v4Int === null) {
      return null;
    }
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    working = `${prefix}${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) {
    return null;
  }
  if (missing < 0) {
    return null;
  }

  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.length !== 8) {
    return null;
  }

  const values: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) {
      return null;
    }
    values.push(Number.parseInt(g, 16));
  }
  return values;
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
  const isV4Mapped =
    g0 === 0 &&
    g1 === 0 &&
    (groups[2] ?? 0) === 0 &&
    (groups[3] ?? 0) === 0 &&
    (groups[4] ?? 0) === 0 &&
    g5 === 0xffff;
  if (isV4Mapped) {
    const v4 = `${(g6 >>> 8) & 0xff}.${g6 & 0xff}.${(g7 >>> 8) & 0xff}.${g7 & 0xff}`;
    return isBlockedIpv4(v4);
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
