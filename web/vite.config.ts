import react from "@vitejs/plugin-react";
import { type Connect, type Plugin, defineConfig } from "vite";

/**
 * Allows only loopback (127.0.0.0/8, ::1) and RFC 1918 private IPv4 Class A
 * (10.0.0.0/8), Class B (172.16.0.0/12), and Class C (192.168.0.0/16) peers.
 */
function isLocalNetworkAddress(rawAddress: string | undefined): boolean {
  if (!rawAddress) {
    return false;
  }
  let ip = rawAddress
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  if (ip === "::1") {
    return true;
  }
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice("::ffff:".length);
  }

  const parts = ip.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return false;
    }
    const n = Number(part);
    if (n < 0 || n > 255) {
      return false;
    }
    octets.push(n);
  }

  const a = octets[0] ?? -1;
  const b = octets[1] ?? -1;
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 10) return true; // RFC 1918 Class A 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918 Class B 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC 1918 Class C 192.168.0.0/16
  return false;
}

const localNetworkGuard: Connect.NextHandleFunction = (req, res, next) => {
  if (!isLocalNetworkAddress(req.socket.remoteAddress)) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Forbidden: rss.app is restricted to local network (IPv4 Class A/B/C and loopback).");
    return;
  }
  next();
};

function localNetworkOnlyPlugin(): Plugin {
  return {
    name: "rss-app-local-network-only",
    configureServer(server) {
      server.middlewares.use(localNetworkGuard);
      server.httpServer?.on("upgrade", (req, socket) => {
        if (!isLocalNetworkAddress(req.socket.remoteAddress)) {
          socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
          socket.destroy();
        }
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(localNetworkGuard);
    },
  };
}

const LOCAL_ALLOWED_HOSTS = [".local", ".internal", ".lan", ".home.arpa"];

export default defineConfig({
  plugins: [react(), localNetworkOnlyPlugin()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: LOCAL_ALLOWED_HOSTS,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    allowedHosts: LOCAL_ALLOWED_HOSTS,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        changeOrigin: false,
      },
    },
  },
});
