import { isIP } from "node:net";
import {
  type Ipv4Cidr,
  buildIpv4Cidr,
  expandIpv6,
  extractMappedIpv4FromIpv6,
  ipv4MatchesAnyCidr,
  parseIpv4ToInt,
} from "./ip.ts";

/**
 * Inbound serving allowlist:
 * - Loopback (127.0.0.0/8)
 * - RFC 1918 Private IPv4 Class A (10.0.0.0/8)
 * - RFC 1918 Private IPv4 Class B (172.16.0.0/12)
 * - RFC 1918 Private IPv4 Class C (192.168.0.0/16)
 */
const LOCAL_NETWORK_IPV4_CIDRS: readonly Ipv4Cidr[] = [
  buildIpv4Cidr("127.0.0.0", 8),
  buildIpv4Cidr("10.0.0.0", 8),
  buildIpv4Cidr("172.16.0.0", 12),
  buildIpv4Cidr("192.168.0.0", 16),
];

const PRIVATE_LAN_IPV4_CIDRS: readonly Ipv4Cidr[] = [
  buildIpv4Cidr("10.0.0.0", 8),
  buildIpv4Cidr("172.16.0.0", 12),
  buildIpv4Cidr("192.168.0.0", 16),
];

const LOCAL_ORIGIN_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];

export function isLocalNetworkIpv4(ip: string): boolean {
  const ipInt = parseIpv4ToInt(ip);
  if (ipInt === null) {
    return false;
  }
  return ipv4MatchesAnyCidr(ipInt, LOCAL_NETWORK_IPV4_CIDRS);
}

export function isPrivateLanIpv4(ip: string): boolean {
  const ipInt = parseIpv4ToInt(ip);
  if (ipInt === null) {
    return false;
  }
  return ipv4MatchesAnyCidr(ipInt, PRIVATE_LAN_IPV4_CIDRS);
}

/**
 * Returns true strictly for loopback (127.0.0.0/8, ::1) and RFC 1918 private
 * IPv4 Class A (10.0.0.0/8), Class B (172.16.0.0/12), and Class C (192.168.0.0/16)
 * addresses (including IPv4-mapped IPv6 forms like ::ffff:192.168.1.10).
 */
export function isLocalNetworkIp(ip: string): boolean {
  const clean =
    ip
      .trim()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  const version = isIP(clean);
  if (version === 4) {
    return isLocalNetworkIpv4(clean);
  }
  if (version === 6) {
    const groups = expandIpv6(clean);
    if (!groups) {
      return false;
    }
    const isLoopback =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0 &&
      groups[6] === 0 &&
      groups[7] === 1;
    if (isLoopback) {
      return true;
    }
    const mappedV4 = extractMappedIpv4FromIpv6(groups);
    return mappedV4 ? isLocalNetworkIpv4(mappedV4) : false;
  }
  return false;
}

/**
 * Allowed bind hosts for serving the app on localhost or private LAN/VPN interfaces:
 * - "0.0.0.0" (all IPv4 interfaces; paired with inbound local-network IP middleware)
 * - "localhost", "::1"
 * - any loopback or RFC 1918 Class A/B/C IPv4 address
 */
export function isAllowedBindHost(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (normalized === "0.0.0.0" || normalized === "localhost" || normalized === "::1") {
    return true;
  }
  return isLocalNetworkIp(normalized);
}

/**
 * Validates browser CORS Origin headers for local/LAN/Twingate access.
 * Paired with inbound TCP peer IP enforcement in localNetworkOnlyMiddleware.
 */
export function isAllowedLocalOrigin(origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    return false;
  }

  if (host === "localhost" || LOCAL_ORIGIN_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }

  return isLocalNetworkIp(host);
}
