export interface FramePolicyEvaluation {
  embeddable: boolean;
  reason: string | null;
}

/**
 * Evaluates standard HTTP framing security headers (`Content-Security-Policy: frame-ancestors`
 * across all combined CSP policies, and `X-Frame-Options`) to determine whether a third-party
 * page permits being embedded inside a browser <iframe>.
 */
export function evaluateFrameEmbeddingPolicy(headers: Headers): FramePolicyEvaluation {
  const rawCsp = headers.get("content-security-policy");
  let sawFrameAncestors = false;

  if (rawCsp) {
    // Multiple Content-Security-Policy headers are comma-joined by Fetch API Headers;
    // browsers enforce the intersection of all policies.
    const policies = rawCsp
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);

    for (const policy of policies) {
      const directives = policy
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean);

      for (const directive of directives) {
        const lower = directive.toLowerCase();
        if (!lower.startsWith("frame-ancestors")) {
          continue;
        }
        const tokens = lower.split(/\s+/).slice(1);
        if (tokens.length === 0) {
          continue;
        }
        sawFrameAncestors = true;
        // Only wildcard `*` or broad `http:` / `https:` allows cross-origin local iframe embedding.
        const allowsCrossOrigin = tokens.some(
          (token) => token === "*" || token === "http:" || token === "https:",
        );
        if (!allowsCrossOrigin) {
          return {
            embeddable: false,
            reason: `Content-Security-Policy: ${directive}`,
          };
        }
      }
    }
  }

  // CSP frame-ancestors supersedes X-Frame-Options in modern browsers when present.
  if (sawFrameAncestors) {
    return { embeddable: true, reason: null };
  }

  const xfo = headers.get("x-frame-options")?.trim();
  if (xfo) {
    const upper = xfo.toUpperCase();
    if (upper.includes("DENY") || upper.includes("SAMEORIGIN") || upper.includes("ALLOW-FROM")) {
      return {
        embeddable: false,
        reason: `X-Frame-Options: ${xfo}`,
      };
    }
  }

  return { embeddable: true, reason: null };
}
