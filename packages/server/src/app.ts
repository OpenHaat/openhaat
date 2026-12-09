import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildSite, checkStoreUrl, readCsv, type Fetcher, type SiteFiles, type UcpProduct } from "@openhaat/core";
import { createOpenHaatServer, createUcpCatalogServer, isUcpFeed, VERSION } from "@openhaat/mcp";

export interface AppOptions {
  /** Public base URL of this server, e.g. https://openhaat.dev (no trailing slash). */
  publicUrl: string;
  /** Folder with the built website (packages/web/dist). */
  webDir?: string;
  /** CSV used for the /demo store. */
  demoCatalogCsv?: string;
  /** Fetcher for store checks (must be SSRF-safe in production). */
  checkFetcher: Fetcher;
  /** Fetcher for UCP feeds (must be SSRF-safe in production). */
  feedFetcher: Fetcher;
  feedCacheMs?: number;
  maxFeedProducts?: number;
  rateLimitPerMinute?: number;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".csv": "text/csv; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
};

function send(res: ServerResponse, status: number, body: string | Buffer, type = "application/json; charset=utf-8", extra: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": type, "x-content-type-options": "nosniff", ...extra });
  res.end(body);
}
const sendJson = (res: ServerResponse, status: number, data: unknown, extra: Record<string, string> = {}) =>
  send(res, status, JSON.stringify(data, null, 2), "application/json; charset=utf-8", extra);

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-session-id, authorization",
  "access-control-expose-headers": "mcp-session-id",
};

async function readBody(req: IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw Object.assign(new Error("Request body too large"), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : undefined;
}

function clientIp(req: IncomingMessage): string {
  const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
  return fwd || req.socket.remoteAddress || "unknown";
}

export function createApp(opts: AppOptions) {
  const publicUrl = opts.publicUrl.replace(/\/+$/, "");
  const feedCacheMs = opts.feedCacheMs ?? 5 * 60_000;
  const maxFeedProducts = opts.maxFeedProducts ?? 20_000;
  const perMinute = opts.rateLimitPerMinute ?? 20;
  const hits = new Map<string, { count: number; reset: number }>();
  const feedCache = new Map<string, { at: number; products: UcpProduct[] }>();

  const limited = (req: IncomingMessage, key: string) => {
    const k = `${key}:${clientIp(req)}`;
    const now = Date.now();
    const h = hits.get(k);
    if (!h || h.reset < now) {
      hits.set(k, { count: 1, reset: now + 60_000 });
      if (hits.size > 50_000) hits.clear();
      return false;
    }
    h.count++;
    return h.count > perMinute;
  };

  // Demo store: generated from a sample catalog, served from memory at /demo.
  let demo: SiteFiles | undefined;
  let demoProducts: UcpProduct[] = [];
  const demoFeedUrl = `${publicUrl}/demo/feeds/ucp-products.json`;
  if (opts.demoCatalogCsv) {
    const catalog = readCsv(opts.demoCatalogCsv);
    demo = buildSite(catalog, {
      store: { name: "Desi Kitchen (OpenHaat demo store)", returnPolicyUrl: `${publicUrl}/demo/` },
      baseUrl: `${publicUrl}/demo`,
      mcpEndpoint: `${publicUrl}/ucp/mcp?feed=${encodeURIComponent(demoFeedUrl)}`,
    });
    demoProducts = JSON.parse(demo.get("feeds/ucp-products.json")!).products;
  }

  async function loadFeed(feedUrl: string): Promise<UcpProduct[]> {
    if (feedUrl === demoFeedUrl && demo) return demoProducts;
    const cached = feedCache.get(feedUrl);
    if (cached && Date.now() - cached.at < feedCacheMs) return cached.products;
    const r = await opts.feedFetcher(feedUrl);
    if (r.status !== 200) throw new Error(`Feed returned HTTP ${r.status}`);
    const data = JSON.parse(r.text);
    if (!isUcpFeed(data)) throw new Error("Feed is not an OpenHaat/UCP products file ({ products: [...] }).");
    if (data.products.length > maxFeedProducts) throw new Error(`Feed has more than ${maxFeedProducts} products.`);
    feedCache.set(feedUrl, { at: Date.now(), products: data.products });
    if (feedCache.size > 500) feedCache.delete(feedCache.keys().next().value!);
    return data.products;
  }

  async function handleMcp(req: IncomingMessage, res: ServerResponse, makeServer: () => ReturnType<typeof createOpenHaatServer>) {
    if (req.method !== "POST") return sendJson(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. This MCP endpoint is stateless: use POST." }, id: null }, CORS);
    let body: unknown;
    try {
      body = await readBody(req, 4_000_000);
    } catch (e: any) {
      return sendJson(res, e.status ?? 400, { jsonrpc: "2.0", error: { code: -32700, message: e.message }, id: null }, CORS);
    }
    const server = makeServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  async function serveStatic(res: ServerResponse, root: string, path: string, fallback?: string): Promise<boolean> {
    const full = normalize(join(root, path));
    if (!full.startsWith(resolve(root))) return false;
    try {
      const s = await stat(full);
      const file = s.isDirectory() ? join(full, "index.html") : full;
      const body = await readFile(file);
      const ext = extname(file);
      send(res, 200, body, MIME[ext] ?? "application/octet-stream", { "cache-control": ext === ".html" ? "no-cache" : "public, max-age=3600" });
      return true;
    } catch {
      if (fallback) return serveStatic(res, root, fallback);
      return false;
    }
  }

  return async function handler(req: IncomingMessage, res: ServerResponse) {
    try {
      const url = new URL(req.url ?? "/", publicUrl);
      const path = decodeURIComponent(url.pathname);
      if (req.method === "OPTIONS") return send(res, 204, "", "text/plain", CORS);

      if (path === "/api/health") return sendJson(res, 200, { ok: true, version: VERSION }, CORS);

      if (path === "/api/check") {
        const target = url.searchParams.get("url");
        if (!target) return sendJson(res, 400, { error: "Pass ?url=" }, CORS);
        if (limited(req, "check")) return sendJson(res, 429, { error: "Too many checks. Try again in a minute." }, CORS);
        const result = await checkStoreUrl(target, opts.checkFetcher);
        return sendJson(res, 200, result, CORS);
      }

      if (path === "/mcp") {
        if (req.method === "POST" && limited(req, "mcp")) return sendJson(res, 429, { jsonrpc: "2.0", error: { code: -32000, message: "Rate limited" }, id: null }, CORS);
        return handleMcp(req, res, () => createOpenHaatServer({ allowFiles: false, fetcher: opts.checkFetcher }));
      }

      if (path === "/ucp/mcp") {
        const feed = url.searchParams.get("feed");
        if (!feed) return sendJson(res, 400, { error: "Pass ?feed=<https URL of feeds/ucp-products.json>" }, CORS);
        return handleMcp(req, res, () => createUcpCatalogServer(() => loadFeed(feed), "openhaat-ucp-catalog"));
      }

      if (path === "/demo" || path.startsWith("/demo/")) {
        if (!demo) return sendJson(res, 404, { error: "Demo not configured" });
        let rel = path.replace(/^\/demo\/?/, "") || "index.html";
        if (rel.endsWith("/")) rel += "index.html";
        const body = demo.get(rel);
        if (body === undefined) return send(res, 404, "Not found", "text/plain; charset=utf-8");
        const type = rel === ".well-known/ucp" ? "application/json; charset=utf-8" : MIME[extname(rel)] ?? "text/plain; charset=utf-8";
        return send(res, 200, body, type, rel.startsWith("feeds/") || rel.startsWith(".well-known/") ? CORS : {});
      }

      if (opts.webDir && (req.method === "GET" || req.method === "HEAD")) {
        if (await serveStatic(res, opts.webDir, path === "/" ? "index.html" : path, "index.html")) return;
      }
      return send(res, 404, "Not found", "text/plain; charset=utf-8");
    } catch (e: any) {
      if (!res.headersSent) sendJson(res, 500, { error: e?.message ?? "Server error" }, CORS);
      else res.end();
    }
  };
}
