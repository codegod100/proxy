import http from "node:http";
import { Buffer } from "node:buffer";
import os from "node:os";
import { execFileSync } from "node:child_process";

function resolveTailscaleIp() {
  try {
    const out = execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8" });
    const ip = out.split("\n").map((l) => l.trim()).find(Boolean);
    if (ip) return ip;
  } catch {}
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family === "IPv4" && addr.address.startsWith("100.")) {
        return addr.address;
      }
    }
  }
  throw new Error("Could not determine Tailscale IP. Is tailscale up?");
}

function resolveHost(raw) {
  if (!raw || raw === "tailscale") return resolveTailscaleIp();
  return raw;
}

const config = {
  port: Number(process.env.PORT ?? 3000),
  host: resolveHost(process.env.HOST),
  targetBaseUrl: (process.env.TARGET_BASE_URL ?? "https://api.openai.com").replace(/\/+$/, ""),
  targetApiKey: process.env.TARGET_API_KEY ?? process.env.OPENAI_API_KEY ?? "",
  proxyApiKey: process.env.PROXY_API_KEY ?? "",
  timeoutMs: Number(process.env.TIMEOUT_MS ?? 300000),
  verbose: process.env.VERBOSE === "1" || process.env.VERBOSE === "true",
};

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

function log(...args) {
  if (config.verbose) console.log("[proxy]", ...args);
}

function checkClientAuth(req) {
  if (!config.proxyApiKey) return true;
  const auth = req.headers["authorization"] ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  return token === config.proxyApiKey;
}

function buildTargetHeaders(req) {
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  if (config.targetApiKey) {
    headers["authorization"] = `Bearer ${config.targetApiKey}`;
  }
  return headers;
}

const server = http.createServer(async (req, res) => {
  const start = Date.now();

  if (req.method === "GET" && (req.url === "/health" || req.url === "/healthz")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", target: config.targetBaseUrl }));
    return;
  }

  if (!checkClientAuth(req)) {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Unauthorized", type: "invalid_request_error" } }));
    return;
  }

  const targetUrl = config.targetBaseUrl + req.url;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : req;

    log(req.method, req.url, "->", targetUrl);

    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: buildTargetHeaders(req),
      body,
      duplex: body ? "half" : undefined,
      signal: controller.signal,
    });

    const resHeaders = {};
    upstream.headers.forEach((value, key) => {
      if (HOP_BY_HOP.has(key.toLowerCase())) return;
      resHeaders[key] = value;
    });

    res.writeHead(upstream.status, resHeaders);

    if (upstream.body) {
      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    }
    res.end();
    log(req.method, req.url, upstream.status, `${Date.now() - start}ms`);
  } catch (err) {
    const aborted = err?.name === "AbortError";
    log("error", req.url, err?.message);
    if (!res.headersSent) {
      res.writeHead(aborted ? 504 : 502, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            message: aborted ? "Upstream request timed out" : `Proxy error: ${err?.message ?? "unknown"}`,
            type: aborted ? "timeout_error" : "proxy_error",
          },
        }),
      );
    } else {
      res.end();
    }
  } finally {
    clearTimeout(timeout);
  }
});

server.requestTimeout = 0;
server.headersTimeout = 0;

server.listen(config.port, config.host, () => {
  console.log(`OpenAI-compatible proxy listening on http://${config.host}:${config.port}`);
  console.log(`Forwarding to: ${config.targetBaseUrl}`);
  console.log(`Upstream auth: ${config.targetApiKey ? "configured" : "passthrough from client"}`);
  console.log(`Client auth:   ${config.proxyApiKey ? "required (PROXY_API_KEY)" : "open"}`);
});
