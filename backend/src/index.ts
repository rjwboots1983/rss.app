import { createApp } from "./api/app.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./storage/database.ts";

const config = loadConfig();
openDatabase(config.dbPath);

const app = createApp({ config });

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: app.fetch,
});

console.log(
  `rss.app backend listening on http://${server.hostname}:${server.port} (env=${config.env}, auth=local-anonymous)`,
);
