import { networkInterfaces } from "node:os";
import { loadConfig } from "./config.ts";
import { createAppContainer } from "./container.ts";
import { isPrivateLanIpv4 } from "./domain/local-network.ts";

function getLocalLanIpv4Addresses(): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal && isPrivateLanIpv4(entry.address)) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

const config = loadConfig();
const container = createAppContainer(config);

if (config.enablePoller) {
  container.poller.start();
}

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch(req, srv) {
    const clientIp = srv.requestIP(req)?.address ?? null;
    return container.app.fetch(req, { clientIp });
  },
});

const lanUrls = getLocalLanIpv4Addresses().map((ip) => `http://${ip}:${server.port}`);
console.log(
  `rss.app backend listening on http://${server.hostname}:${server.port} (env=${config.env}, scope=local-network-rfc1918, auth=local-anonymous, poller=${config.enablePoller})`,
);
if (config.host === "0.0.0.0" && lanUrls.length > 0) {
  console.log(`rss.app backend LAN/VPN addresses: ${lanUrls.join(", ")}`);
}

const shutdown = () => {
  container.close();
  server.stop();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
