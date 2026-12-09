import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Fetcher } from "@openhaat/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { isBlockedIp, safeFetcher } from "../src/safe-fetch.js";

const csv = readFileSync(resolve(__dirname, "../../../examples/grocery.csv"), "utf8");
// Tests talk to localhost, so they use a plain fetcher. Production uses safeFetcher.
const plain: Fetcher = async (url) => {
  const r = await fetch(url);
  return { status: r.status, url: r.url, text: await r.text() };
};

let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  server.on("request", createApp({ publicUrl: base, demoCatalogCsv: csv, checkFetcher: plain, feedFetcher: plain }));
});
afterAll(() => server.close());

async function mcp(path: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + path)));
  return client;
}

describe("server", () => {
  it("health", async () => {
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({ ok: true });
  });

  it("serves the demo store with a UCP profile", async () => {
    const profile = await (await fetch(`${base}/demo/.well-known/ucp`)).json();
    const endpoint = profile.ucp.services["dev.ucp.shopping"][0].endpoint;
    expect(endpoint).toBe(`${base}/ucp/mcp?feed=${encodeURIComponent(`${base}/demo/feeds/ucp-products.json`)}`);
    expect((await fetch(`${base}/demo/llms.txt`)).status).toBe(200);
  });

  it("acts as a UCP catalog MCP endpoint for the demo feed (like a real agent would)", async () => {
    const profile = await (await fetch(`${base}/demo/.well-known/ucp`)).json();
    const endpoint = new URL(profile.ucp.services["dev.ucp.shopping"][0].endpoint);
    const client = await mcp(endpoint.pathname + endpoint.search);
    const r: any = await client.callTool({ name: "search_catalog", arguments: { meta: { "ucp-agent": { profile: "https://agent.example/p.json" } }, catalog: { query: "ghee" } } });
    expect(r.structuredContent.products[0].title).toBe("Desi Cow Ghee 500 ml");
    await client.close();
  });

  it("serves any external feed URL", async () => {
    const client = await mcp(`/ucp/mcp?feed=${encodeURIComponent(`${base}/demo/feeds/ucp-products.json`)}&x=1`);
    const r: any = await client.callTool({ name: "lookup_catalog", arguments: { catalog: { ids: ["DK-CHAI-250"] } } });
    expect(r.structuredContent.products).toHaveLength(1);
    await client.close();
  });

  it("returns a tool error when a feed is not UCP", async () => {
    const client = await mcp(`/ucp/mcp?feed=${encodeURIComponent(`${base}/demo/llms.txt`)}`);
    const r: any = await client.callTool({ name: "search_catalog", arguments: { catalog: { query: "x" } } });
    expect(r.isError).toBe(true);
    await client.close();
  });

  it("exposes OpenHaat tools at /mcp", async () => {
    const client = await mcp("/mcp");
    const r: any = await client.callTool({ name: "score_catalog", arguments: { csv } });
    expect(JSON.parse(r.content[0].text).score).toBeGreaterThanOrEqual(85);
    await client.close();
  });

  it("checks a store via the API", async () => {
    const r = await (await fetch(`${base}/api/check?url=${encodeURIComponent(`${base}/demo/`)}`)).json();
    expect(r.reachable).toBe(true);
    expect(r.checks.find((c: any) => c.key === "product_data").status).toBe("pass");
  });

  it("rejects GET on stateless MCP endpoints", async () => {
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
  });
});

describe("SSRF protection", () => {
  it("blocks private and loopback addresses", async () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "0.0.0.0"]) expect(isBlockedIp(ip), ip).toBe(true);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    const f = safeFetcher();
    await expect(f(`${base}/api/health`)).rejects.toThrow();
    await expect(f("http://localhost:80/")).rejects.toThrow();
    await expect(f("http://169.254.169.254/latest/meta-data/")).rejects.toThrow();
    await expect(f("file:///etc/passwd")).rejects.toThrow();
  });
});
