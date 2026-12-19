import { createHash } from "node:crypto";
import { ValidationError } from "./errors.ts";

const TRACKING_PARAM_PREFIXES = ["utm_", "mc_", "mtm_", "pk_", "hsa_"];

const TRACKING_PARAM_EXACT = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "yclid",
  "igshid",
  "ref_src",
  "ref_url",
  "si",
  "spm",
  "vero_id",
  "vero_conv",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "oly_anon_id",
  "oly_enc_id",
]);

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  if (TRACKING_PARAM_EXACT.has(lower)) {
    return true;
  }
  return TRACKING_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Validates and canonicalizes an external HTTP(S) URL:
 * - rejects non-http(s) protocols and embedded credentials
 * - strips known tracking query parameters
 * - removes URL fragments
 * - normalizes hostname casing and default ports
 */
export function normalizeExternalUrl(rawUrl: string, baseUrl?: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new ValidationError("URL cannot be empty");
  }

  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    throw new ValidationError(`Invalid URL: ${trimmed}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ValidationError(`Unsupported URL protocol: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new ValidationError("URLs containing embedded credentials are not allowed");
  }

  parsed.hash = "";

  const keptParams: [string, string][] = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      keptParams.push([key, value]);
    }
  }
  keptParams.sort(([a], [b]) => a.localeCompare(b));

  parsed.search = "";
  for (const [key, value] of keptParams) {
    parsed.searchParams.append(key, value);
  }

  // Remove trailing slash on non-root paths only when there is no query string
  const formatted = parsed.toString();
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/") && parsed.search === "") {
    return formatted.slice(0, -1);
  }
  return formatted;
}

export function tryNormalizeExternalUrl(rawUrl: string, baseUrl?: string): string | null {
  try {
    return normalizeExternalUrl(rawUrl, baseUrl);
  } catch {
    return null;
  }
}

export function computeStableGuid(
  sourceId: string,
  rawGuid: string | null,
  canonicalUrl: string,
): string {
  const seed = rawGuid?.trim()
    ? `${sourceId}::guid::${rawGuid.trim()}`
    : `${sourceId}::url::${canonicalUrl}`;
  return createHash("sha256").update(seed).digest("hex");
}
