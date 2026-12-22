import type { MiddlewareHandler } from "hono";
import type { AppConfig } from "../config.ts";
import { ForbiddenError } from "../domain/errors.ts";
import { isLocalNetworkIp } from "../domain/local-network.ts";

export interface RequestBindings {
  clientIp?: string | null;
}

/**
 * Applies strict privacy & security headers to every response so browser clients
 * never leak referrer headers or render untrusted content insecurely.
 */
export function privacyHeadersMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Permissions-Policy", "interest-cohort=(), camera=(), microphone=(), geolocation=()");
    if (!c.res.headers.has("Content-Security-Policy")) {
      c.header(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
    }
  };
}

/**
 * Enforces that inbound HTTP requests originate exclusively from loopback
 * (127.0.0.0/8, ::1) or RFC 1918 private IPv4 Class A (10.0.0.0/8),
 * Class B (172.16.0.0/12), and Class C (192.168.0.0/16) addresses.
 * Uses only the real TCP peer IP (never spoofable X-Forwarded-For headers).
 */
export function localNetworkOnlyMiddleware(config: AppConfig): MiddlewareHandler {
  return async (c, next) => {
    const env = c.env as RequestBindings | undefined;
    const clientIp = env?.clientIp;

    // In-process app.request() calls in automated tests have no TCP socket unless
    // a test explicitly passes { clientIp } in the second fetch() argument.
    if (clientIp === undefined && config.env === "test") {
      await next();
      return;
    }

    if (typeof clientIp !== "string" || !isLocalNetworkIp(clientIp)) {
      throw new ForbiddenError(
        "Access is restricted to local network clients (loopback and IPv4 Class A/B/C private ranges)",
      );
    }

    await next();
  };
}

/**
 * Pluggable authentication boundary.
 * In local-network anonymous mode, auth is intentionally disabled and zero
 * end-user PII is collected or stored.
 */
export function localAuthBoundaryMiddleware(_config: AppConfig): MiddlewareHandler {
  return async (_c, next) => {
    await next();
  };
}
