export interface Ipv4Cidr {
  network: number;
  mask: number;
}

export function parseIpv4ToInt(ip: string): number | null {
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

export function buildIpv4Cidr(network: string, prefixLen: number): Ipv4Cidr {
  const netInt = parseIpv4ToInt(network);
  if (netInt === null) {
    throw new Error(`Invalid static CIDR network: ${network}`);
  }
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return { network: (netInt & mask) >>> 0, mask };
}

export function ipv4MatchesAnyCidr(ipInt: number, cidrs: readonly Ipv4Cidr[]): boolean {
  return cidrs.some((cidr) => (ipInt & cidr.mask) >>> 0 === cidr.network);
}

export function expandIpv6(ip: string): number[] | null {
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

export function extractMappedIpv4FromIpv6(groups: readonly number[]): string | null {
  const isV4Mapped =
    (groups[0] ?? 0) === 0 &&
    (groups[1] ?? 0) === 0 &&
    (groups[2] ?? 0) === 0 &&
    (groups[3] ?? 0) === 0 &&
    (groups[4] ?? 0) === 0 &&
    (groups[5] ?? 0) === 0xffff;
  if (!isV4Mapped) {
    return null;
  }
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;
  return `${(g6 >>> 8) & 0xff}.${g6 & 0xff}.${(g7 >>> 8) & 0xff}.${g7 & 0xff}`;
}
