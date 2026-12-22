import type { Database } from "bun:sqlite";
import type { Hono } from "hono";
import { createApp } from "./api/app.ts";
import { registerApiRoutes } from "./api/routes.ts";
import type { AppConfig } from "./config.ts";
import { FeedService } from "./services/feed-service.ts";
import { MediaProxyService } from "./services/media-proxy-service.ts";
import { type MediaUrlSigner, createMediaUrlSigner } from "./services/media-signer.ts";
import { PoliteFetcher, type PoliteFetcherOptions } from "./services/polite-fetcher.ts";
import { FeedPoller } from "./services/poller.ts";
import { openDatabase } from "./storage/database.ts";
import { FolderRepository, ItemRepository, SourceRepository } from "./storage/repositories.ts";

export interface AppContainer {
  config: AppConfig;
  db: Database;
  app: Hono;
  folders: FolderRepository;
  sources: SourceRepository;
  items: ItemRepository;
  mediaSigner: MediaUrlSigner;
  fetcher: PoliteFetcher;
  feedService: FeedService;
  mediaProxy: MediaProxyService;
  poller: FeedPoller;
  close(): void;
}

export function createAppContainer(
  config: AppConfig,
  fetcherOverrides?: PoliteFetcherOptions,
): AppContainer {
  const db = openDatabase(config.dbPath);
  const folders = new FolderRepository(db);
  const sources = new SourceRepository(db);
  const items = new ItemRepository(db);
  const mediaSigner = createMediaUrlSigner(config.mediaProxySecret);

  const fetcher = new PoliteFetcher({
    allowLocalUpstreamForTests: config.allowLocalUpstreamForTests,
    ...fetcherOverrides,
  });

  const feedService = new FeedService(folders, sources, items, fetcher, mediaSigner);
  const mediaProxy = new MediaProxyService(fetcher, mediaSigner);
  const poller = new FeedPoller(feedService, config.pollIntervalMs);

  const app = createApp({
    config,
    registerRoutes: (honoApp) => {
      registerApiRoutes(honoApp, {
        folders,
        sources,
        items,
        feedService,
        mediaProxy,
        mediaSigner,
      });
    },
  });

  return {
    config,
    db,
    app,
    folders,
    sources,
    items,
    mediaSigner,
    fetcher,
    feedService,
    mediaProxy,
    poller,
    close() {
      poller.stop();
      db.close();
    },
  };
}
