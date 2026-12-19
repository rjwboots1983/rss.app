import { createHmac, timingSafeEqual } from "node:crypto";

export interface MediaUrlSigner {
  sign(targetUrl: string): string;
  verify(targetUrl: string, signature: string): boolean;
  buildProxyPath(targetUrl: string): string;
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
    return `/api/v1/media/proxy?${params.toString()}`;
  };

  return { sign, verify, buildProxyPath };
}
