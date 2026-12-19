import { Hono } from "hono";
import { cors } from "hono/cors";
import { ZodError } from "zod";
import type { AppConfig } from "../config.ts";
import { DomainError } from "../domain/errors.ts";
import { localAuthBoundaryMiddleware, privacyHeadersMiddleware } from "./middleware.ts";

export interface AppDependencies {
  config: AppConfig;
  registerRoutes?: (app: Hono) => void;
}

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();

  app.use(
    "/api/*",
    cors({
      origin: (origin) => {
        if (!origin) {
          return "";
        }
        // Only allow localhost origins in local mode.
        if (
          origin.startsWith("http://127.0.0.1:") ||
          origin.startsWith("http://localhost:") ||
          origin === "http://127.0.0.1" ||
          origin === "http://localhost"
        ) {
          return origin;
        }
        return "";
      },
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type"],
    }),
  );

  app.use("*", privacyHeadersMiddleware());
  app.use("/api/*", localAuthBoundaryMiddleware(deps.config));

  app.get("/api/v1/health", (c) => {
    return c.json({
      status: "ok",
      env: deps.config.env,
      authMode: "local-anonymous",
      pollingEnabled: deps.config.enablePoller,
      version: "1.0.0",
    });
  });

  if (deps.registerRoutes) {
    deps.registerRoutes(app);
  }

  app.onError((err, c) => {
    if (err instanceof DomainError) {
      return c.json(
        {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
        err.statusCode as 400 | 403 | 404 | 409 | 422 | 500,
      );
    }

    if (err instanceof ZodError) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: { issues: err.issues },
        },
        400,
      );
    }

    return c.json(
      {
        code: "INTERNAL_ERROR",
        message: deps.config.env === "prod" ? "Internal server error" : err.message,
      },
      500,
    );
  });

  app.notFound((c) => {
    return c.json(
      {
        code: "NOT_FOUND",
        message: `Route '${c.req.method} ${c.req.path}' not found`,
      },
      404,
    );
  });

  return app;
}
