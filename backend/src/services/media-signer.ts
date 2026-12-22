import { createHmac, timingSafeEqual } from "node:crypto";
import { tryNormalizeExternalUrl } from "../domain/url.ts";

const PROXY_PATH_PREFIX = "/api/v1/media/proxy?";
const STORED_PROXY_SRC_PATTERN = /src="(\/api\/v1\/media\/proxy\?[^"]+)"/g;

export interface MediaUrlSigner {
  sign(targetUrl: string): string;
  verify(targetUrl: string, signature: string): boolean;
  buildProxyPath(targetUrl: string): string;
  resignHtmlProxyUrls(html: string | null): string | null;
}

export function createMediaUrlSigner(secret: string): MediaUrlSigner {
  const sign = (targetUrl: string): string => {
    return createHmac("sha256", secret).update(targetUrl).digest("base64url");
  };

  const verify = (targetUrl: string, signature: string): boolean => {
    if (!signature) {
      return false;
    }
    const expected = sign(targetUrl);
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(signature, "utf8");
    if (a.length !== b.length) {
      return false;
    }
    return timingSafeEqual(a, b);
  };

  const buildProxyPath = (targetUrl: string): string => {
    const sig = sign(targetUrl);
    const params = new URLSearchParams({ url: targetUrl, sig });
    return `${PROXY_PATH_PREFIX}${params.toString()}`;
  };

  const resignHtmlProxyUrls = (html: string | null): string | null => {
    if (!html || !html.includes(PROXY_PATH_PREFIX)) {
      return html;
    }
    return html.replace(STORED_PROXY_SRC_PATTERN, (fullMatch, rawAttrValue: string) => {
      const decodedAttr = rawAttrValue.replaceAll("&amp;", "&");
      const queryPart = decodedAttr.slice(PROXY_PATH_PREFIX.length);
      const params = new URLSearchParams(queryPart);
      const targetUrl = params.get("url");
      const normalized = targetUrl ? tryNormalizeExternalUrl(targetUrl) : null;
      if (!normalized) {
        return fullMatch;
      }
      const resigned = buildProxyPath(normalized).replaceAll("&", "&amp;");
      return `src="${resigned}"`;
    });
  };

  return { sign, verify, buildProxyPath, resignHtmlProxyUrls };
}
