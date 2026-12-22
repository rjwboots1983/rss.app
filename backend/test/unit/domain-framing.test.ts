import { describe, expect, test } from "bun:test";
import { evaluateFrameEmbeddingPolicy } from "../../src/domain/framing.ts";

describe("evaluateFrameEmbeddingPolicy", () => {
  test("allows pages without restrictive framing headers", () => {
    const res = evaluateFrameEmbeddingPolicy(new Headers({ "content-type": "text/html" }));
    expect(res).toEqual({ embeddable: true, reason: null });
  });

  test("blocks X-Frame-Options DENY and SAMEORIGIN", () => {
    expect(
      evaluateFrameEmbeddingPolicy(new Headers({ "x-frame-options": "DENY" })).embeddable,
    ).toBe(false);
    expect(
      evaluateFrameEmbeddingPolicy(new Headers({ "x-frame-options": "SAMEORIGIN" })).embeddable,
    ).toBe(false);
  });

  test("enforces CSP frame-ancestors and supersedes X-Frame-Options", () => {
    const blockedSelf = evaluateFrameEmbeddingPolicy(
      new Headers({ "content-security-policy": "default-src 'self'; frame-ancestors 'self'" }),
    );
    expect(blockedSelf.embeddable).toBe(false);
    expect(blockedSelf.reason).toContain("frame-ancestors 'self'");

    const blockedNone = evaluateFrameEmbeddingPolicy(
      new Headers({ "content-security-policy": "frame-ancestors 'none'" }),
    );
    expect(blockedNone.embeddable).toBe(false);

    const allowedWildcard = evaluateFrameEmbeddingPolicy(
      new Headers({
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors *",
      }),
    );
    expect(allowedWildcard).toEqual({ embeddable: true, reason: null });
  });

  test("handles comma-joined multiple CSP headers and ALLOW-FROM X-Frame-Options", () => {
    const multiCsp = evaluateFrameEmbeddingPolicy(
      new Headers({
        "content-security-policy": "default-src 'self', frame-ancestors 'none'",
      }),
    );
    expect(multiCsp.embeddable).toBe(false);
    expect(multiCsp.reason).toContain("frame-ancestors 'none'");

    const allowFrom = evaluateFrameEmbeddingPolicy(
      new Headers({ "x-frame-options": "ALLOW-FROM https://partner.example" }),
    );
    expect(allowFrom.embeddable).toBe(false);
  });
});
