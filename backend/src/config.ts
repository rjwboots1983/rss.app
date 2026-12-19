import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import type { AppEnv } from "./domain/types.ts";

export interface AppConfig {
  env: AppEnv;
  host: string;
  port: number;
  dbPath: string;
  enablePoller: boolean;
  pollIntervalMs: number;
  mediaProxySecret: string;
  allowLocalUpstreamForTests: boolean;
}

export function loadConfig(envVars: Record<string, string | undefined> = process.env): AppConfig {
  const rawEnv = (envVars.APP_ENV ?? envVars.NODE_ENV ?? "dev").toLowerCase();
  const env: AppEnv = rawEnv === "test" ? "test" : rawEnv === "prod" ? "prod" : "dev";

  const requestedHost = envVars.HOST ?? "127.0.0.1";
  // Enforce localhost-only binding in DEV and TEST modes so local-only anonymous instances
  // cannot accidentally be exposed on the LAN.
  const host =
    env === "dev" || env === "test"
      ? requestedHost === "localhost" || requestedHost === "127.0.0.1" || requestedHost === "::1"
        ? requestedHost
        : "127.0.0.1"
      : requestedHost;

  const port = Number.parseInt(envVars.PORT ?? "3000", 10);
  const safePort = Number.isFinite(port) && port >= 0 && port <= 65535 ? port : 3000;

  const dbPath =
    env === "test"
      ? ":memory:"
      : envVars.DB_PATH
        ? resolve(envVars.DB_PATH)
        : resolve(process.cwd(), "../data/rss.sqlite");

  // Background polling is opt-in in DEV and strictly disabled in TEST.
  const enablePoller = env === "test" ? false : envVars.ENABLE_POLLER === "true";

  const pollIntervalSec = Number.parseInt(envVars.POLL_INTERVAL_SECONDS ?? "900", 10);
  const pollIntervalMs =
    Number.isFinite(pollIntervalSec) && pollIntervalSec >= 60 ? pollIntervalSec * 1000 : 900_000;

  // Ephemeral per-process secret prevents media proxy abuse without persisting secrets.
  const mediaProxySecret = envVars.MEDIA_PROXY_SECRET ?? randomBytes(32).toString("hex");

  return {
    env,
    host,
    port: safePort,
    dbPath,
    enablePoller,
    pollIntervalMs,
    mediaProxySecret,
    allowLocalUpstreamForTests: false,
  };
}
