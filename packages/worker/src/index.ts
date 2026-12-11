/**
 * OpenHaat on Cloudflare Workers.
 *
 *   /                 website (static assets from packages/web/dist)
 *   /api/health       health check
 *   /api/check?url=   store readiness check (JSON)
 *   /api/trust?url=   store trust signals (JSON)
 *   /api/store-report POST a report about a store (saved privately for review)
 *   /mcp              OpenHaat MCP tools (stateless Streamable HTTP)
 *   /ucp/mcp?feed=    UCP catalog MCP endpoint for any published UCP feed
 *   /demo/            demo store with a UCP profile
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildSite, checkStoreTrust, checkStoreUrl, readCsv, type Fetcher, type SiteFiles, type StoreCheckResult, type UcpProduct } from "@openhaat/core";
import { REPORT_REASONS, saveCheck, saveReport, saveTrust } from "./db.js";
import { createOpenHaatServer, createUcpCatalogServer, isUcpFeed, VERSION } from "@openhaat/mcp/servers";
import demoCsv from "../../../examples/grocery.csv";

export interface Env {
  ASSETS: Fetcher_;
  PUBLIC_URL?: string;
  /** Optional D1 database for saving store checks. Without it, nothing is saved. */
  DB?: D1Database;
  /** Optional Cloudflare Turnstile secret. When set, store reports must include a valid Turnstile token. */
  TURNSTILE_SECRET?: string;
}

async function turnstileOk(env: Env, token: unknown, ip: string | null): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true;
  if (typeof token !== "string" || !token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  return ((await r.json()) as { success?: boolean }).success === true;
}
type Fetcher_ = { fetch(req: Request): Promise<Response> };

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-session-id, authorization",
  "access-control-expose-headers": "mcp-session-id",
};

const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { "content-type": "application/json; charset=utf-8", ...CORS, ...extra } });

// ---------- Outbound fetching ----------
// Workers cannot reach private networks, but we still refuse obvious internal targets and cap time and size.
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?f[cd][0-9a-f]{2}:)/i;

function edgeFetcher(opts: { maxBytes: number; httpsOnly: boolean }): Fetcher {
  return async (input) => {
    const url = new URL(input);
    if (url.protocol !== "https:" && (opts.httpsOnly || url.protocol !== "http:")) throw new Error("Only http(s) URLs are allowed.");
    if (url.username || url.password) throw new Error("URLs with credentials are not allowed.");
    if (PRIVATE_HOST.test(url.hostname)) throw new Error("Blocked address.");
    const res = await fetch(url.toString(), {
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
      headers: { "user-agent": "OpenHaatChecker/0.1 (+https://openhaat.dev)", accept: "text/html,application/json,text/plain,application/xml,*/*;q=0.8" },
    });
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > opts.maxBytes) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
    const buf = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let o = 0;
    for (const c of chunks) {
      buf.set(c, o);
      o += c.byteLength;
    }
    return { status: res.status, url: res.url || url.toString(), contentType: res.headers.get("content-type") ?? undefined, text: new TextDecoder().decode(buf) };
  };
}

const checkFetcher = edgeFetcher({ maxBytes: 3_000_000, httpsOnly: false });
const feedFetcher = edgeFetcher({ maxBytes: 10_000_000, httpsOnly: true });

// ---------- Per-isolate state (best effort; use Cloudflare rate limiting rules for hard limits) ----------
const hits = new Map<string, { count: number; reset: number }>();
function limited(req: Request, key: string, perMinute = 20): boolean {
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  const k = `${key}:${ip}`;
  const now = Date.now();
  const h = hits.get(k);
  if (!h || h.reset < now) {
    if (hits.size > 10_000) hits.clear();
    hits.set(k, { count: 1, reset: now + 60_000 });
    return false;
  }
  return ++h.count > perMinute;
}

const feedCache = new Map<string, { at: number; products: UcpProduct[] }>();
let demo: { base: string; files: SiteFiles; products: UcpProduct[]; feedUrl: string } | undefined;

function getDemo(publicUrl: string) {
  if (demo && demo.base === publicUrl) return demo;
  const feedUrl = `${publicUrl}/demo/feeds/ucp-products.json`;
  const files = buildSite(readCsv(demoCsv), {
    store: { name: "Desi Kitchen (OpenHaat demo store)", returnPolicyUrl: `${publicUrl}/demo/` },
    baseUrl: `${publicUrl}/demo`,
    mcpEndpoint: `${publicUrl}/ucp/mcp?feed=${encodeURIComponent(feedUrl)}`,
  });
  demo = { base: publicUrl, files, products: JSON.parse(files.get("feeds/ucp-products.json")!).products, feedUrl };
  return demo;
}

async function loadFeed(feedUrl: string, publicUrl: string): Promise<UcpProduct[]> {
  const d = getDemo(publicUrl);
  if (feedUrl === d.feedUrl) return d.products;
  const cached = feedCache.get(feedUrl);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.products;
  const r = await feedFetcher(feedUrl);
  if (r.status !== 200) throw new Error(`Feed returned HTTP ${r.status}`);
  const data = JSON.parse(r.text);
  if (!isUcpFeed(data)) throw new Error("Feed is not an OpenHaat/UCP products file ({ products: [...] }).");
  if (data.products.length > 20_000) throw new Error("Feed has more than 20000 products.");
  feedCache.set(feedUrl, { at: Date.now(), products: data.products });
  if (feedCache.size > 200) feedCache.delete(feedCache.keys().next().value!);
  return data.products;
}

async function handleMcp(req: Request, makeServer: () => ReturnType<typeof createOpenHaatServer>): Promise<Response> {
  if (req.method !== "POST") {
    return json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. This MCP endpoint is stateless: use POST." }, id: null }, 405);
  }
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 4_000_000) return json({ jsonrpc: "2.0", error: { code: -32000, message: "Request body too large" }, id: null }, 413);
  const server = makeServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const res = await transport.handleRequest(req);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8",
};

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const save = (source: "web" | "mcp") => (r: StoreCheckResult) => {
      if (env.DB) ctx.waitUntil(saveCheck(env.DB, r, source).catch(() => undefined));
    };
    const url = new URL(req.url);
    const publicUrl = (env.PUBLIC_URL || url.origin).replace(/\/+$/, "");
    const path = url.pathname;
    try {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

      if (path === "/api/health") return json({ ok: true, version: VERSION, runtime: "cloudflare-workers" });

      if (path === "/api/check") {
        const target = url.searchParams.get("url");
        if (!target) return json({ error: "Pass ?url=" }, 400);
        if (limited(req, "check")) return json({ error: "Too many checks. Try again in a minute." }, 429);
        const result = await checkStoreUrl(target, checkFetcher);
        save("web")(result);
        return json(result);
      }

      if (path === "/api/trust") {
        const target = url.searchParams.get("url");
        if (!target) return json({ error: "Pass ?url=" }, 400);
        if (limited(req, "trust")) return json({ error: "Too many checks. Try again in a minute." }, 429);
        const result = await checkStoreTrust(target, checkFetcher);
        if (env.DB) ctx.waitUntil(saveTrust(env.DB, result).catch(() => undefined));
        return json(result);
      }

      if (path === "/api/store-report") {
        if (req.method === "GET") return json({ reasons: REPORT_REASONS });
        if (req.method !== "POST") return json({ error: "Use POST" }, 405);
        if (limited(req, "report", 5)) return json({ error: "Too many reports. Try again in a minute." }, 429);
        if (!env.DB) return json({ error: "Reports are not available right now." }, 503);
        let body: Record<string, unknown>;
        try {
          body = (await req.json()) as Record<string, unknown>;
        } catch {
          return json({ error: "Send JSON." }, 400);
        }
        if (!(await turnstileOk(env, body.turnstileToken, req.headers.get("cf-connecting-ip")))) return json({ error: "Please complete the check and try again." }, 400);
        const res = await saveReport(env.DB, { url: String(body.url ?? ""), reason: String(body.reason ?? ""), details: body.details as string, contact: body.contact as string });
        return json(res, res.ok ? 200 : 400);
      }

      if (path === "/mcp" || path === "/mcp/") {
        if (req.method === "POST" && limited(req, "mcp", 60)) return json({ jsonrpc: "2.0", error: { code: -32000, message: "Rate limited" }, id: null }, 429);
        return handleMcp(req, () => createOpenHaatServer({ fetcher: checkFetcher, onStoreChecked: save("mcp"), onTrustChecked: (r) => { if (env.DB) ctx.waitUntil(saveTrust(env.DB, r).catch(() => undefined)); } }));
      }

      if (path === "/ucp/mcp") {
        const feed = url.searchParams.get("feed");
        if (!feed) return json({ error: "Pass ?feed=<https URL of feeds/ucp-products.json>" }, 400);
        return handleMcp(req, () => createUcpCatalogServer(() => loadFeed(feed, publicUrl)));
      }

      if (path === "/demo" || path.startsWith("/demo/")) {
        if (path === "/demo") return Response.redirect(`${url.origin}/demo/`, 301);
        let rel = path.slice("/demo/".length) || "index.html";
        if (rel.endsWith("/")) rel += "index.html";
        const body = getDemo(publicUrl).files.get(rel);
        if (body === undefined) return new Response("Not found", { status: 404 });
        const ext = rel === ".well-known/ucp" ? "json" : rel.split(".").pop() ?? "txt";
        const extra = rel.startsWith("feeds/") || rel.startsWith(".well-known/") ? CORS : {};
        return new Response(body, { headers: { "content-type": MIME[ext] ?? "text/plain; charset=utf-8", "x-robots-tag": "noindex", ...extra } });
      }

      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: (e as Error)?.message ?? "Server error" }, 500);
    }
  },
};
