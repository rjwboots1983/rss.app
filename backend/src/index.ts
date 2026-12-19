import { loadConfig } from "./config.ts";
import { createAppContainer } from "./container.ts";

const config = loadConfig();
const container = createAppContainer(config);

if (config.enablePoller) {
  container.poller.start();
}

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: container.app.fetch,
});

console.log(
  `rss.app backend listening on http://${server.hostname}:${server.port} (env=${config.env}, auth=local-anonymous, poller=${config.enablePoller})`,
);

const shutdown = () => {
  container.close();
  server.stop();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
