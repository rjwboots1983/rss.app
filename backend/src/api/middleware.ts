import type { MiddlewareHandler } from "hono";
import type { AppConfig } from "../config.ts";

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
 * Pluggable authentication boundary.
 * In DEV and TEST local modes, auth is intentionally disabled (local anonymous workspace)
 * and zero end-user PII is collected or stored.
 */
export function localAuthBoundaryMiddleware(_config: AppConfig): MiddlewareHandler {
  return async (_c, next) => {
    await next();
  };
}
