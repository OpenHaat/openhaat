import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readCsv, toUcpProducts } from "@openhaat/core";
import { describe, expect, it } from "vitest";
import { createOpenHaatServer, createUcpCatalogServer } from "../src/index.js";

const root = resolve(__dirname, "../../..");
const grocery = readFileSync(resolve(root, "examples/grocery.csv"), "utf8");

async function connect(server: ReturnType<typeof createOpenHaatServer>) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const parse = (r: any) => JSON.parse(r.content[0].text);

describe("UCP catalog MCP server", () => {
  const products = toUcpProducts(readCsv(grocery), { store: { name: "Desi Kitchen" } });
  const server = () => createUcpCatalogServer(async () => products);

  it("lists the three UCP tools", async () => {
    const client = await connect(server());
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(["get_product", "lookup_catalog", "search_catalog"]);
  });

  it("search_catalog follows the UCP MCP binding", async () => {
    const client = await connect(server());
    const r: any = await client.callTool({
      name: "search_catalog",
      arguments: {
        meta: { "ucp-agent": { profile: "https://platform.example/profiles/shopping-agent.json" } },
        catalog: { query: "basmati rice", context: { address_country: "IN", postal_code: "560001" }, filters: { price: { max: 25000 } } },
      },
    });
    expect(r.structuredContent.ucp.capabilities["dev.ucp.shopping.catalog.search"]).toBeDefined();
    expect(r.structuredContent.products[0].id).toBe("DK-RICE-1");
    expect(r.structuredContent.products[0].variants[0].metadata["dev.openhaat.india"].mrp.amount).toBe(22000);
  });

  it("lookup_catalog finds by GTIN and get_product returns detail", async () => {
    const client = await connect(server());
    const l: any = await client.callTool({ name: "lookup_catalog", arguments: { catalog: { ids: ["2001234000017"] } } });
    expect(l.structuredContent.products[0].variants[0].inputs[0]).toEqual({ id: "2001234000017", match: "secondary" });
    const g: any = await client.callTool({ name: "get_product", arguments: { catalog: { id: "DK-HONEY-500" } } });
    expect(g.structuredContent.product.title).toBe("Raw Forest Honey 500 g");
  });
});

describe("OpenHaat tools MCP server", () => {
  const fetcher = async (url: string) => ({ status: 404, url, text: "" });

  it("does not expose file paths on a public server", async () => {
    const client = await connect(createOpenHaatServer({ fetcher }));
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(["check_store_trust", "check_store_url", "convert_catalog", "get_catalog_template", "score_catalog"]);
    const score = tools.find((t) => t.name === "score_catalog")!;
    expect(Object.keys((score.inputSchema as any).properties)).not.toContain("path");
  });

  it("scores and converts CSV", async () => {
    const client = await connect(createOpenHaatServer({ fetcher }));
    const s = parse(await client.callTool({ name: "score_catalog", arguments: { csv: grocery } }));
    expect(s.score).toBeGreaterThanOrEqual(85);
    const c = parse(await client.callTool({ name: "convert_catalog", arguments: { csv: grocery, store_name: "Desi Kitchen", format: "ucp" } }));
    expect(c.ucp_products).toHaveLength(8);
    expect(c.acp_feed).toBeUndefined();
  });

  it("returns a tool error for missing input", async () => {
    const client = await connect(createOpenHaatServer({ fetcher }));
    const r: any = await client.callTool({ name: "score_catalog", arguments: {} });
    expect(r.isError).toBe(true);
  });
});

describe("tool documentation for agents", () => {
  // Every argument, at any depth, carries a description, so agents can fill them in correctly.
  const undocumented = (schema: any, path = ""): string[] => {
    const out: string[] = [];
    for (const [k, v] of Object.entries<any>(schema?.properties ?? {})) {
      const p = path ? `${path}.${k}` : k;
      const node = v?.anyOf?.find((x: any) => x.type !== "null") ?? v;
      if (!v?.description && !node?.description) out.push(p);
      if (node?.type === "object") out.push(...undocumented(node, p));
      if (node?.type === "array" && node.items?.type === "object") out.push(...undocumented(node.items, `${p}[]`));
    }
    return out;
  };
  const fetcher = async (url: string) => ({ status: 404, url, text: "" });
  const servers = {
    openhaat: () => createOpenHaatServer({ fetcher }),
    "openhaat (local files)": () => createOpenHaatServer({ fetcher, files: { loadCatalog: async () => readCsv(grocery), writeSite: async () => "" } }),
    ucp: () => createUcpCatalogServer(async () => []),
  };
  for (const [label, make] of Object.entries(servers)) {
    it(`${label}: every tool and argument has a description`, async () => {
      const client = await connect(make());
      for (const t of (await client.listTools()).tools) {
        expect(t.description, t.name).toBeTruthy();
        expect(undocumented(t.inputSchema), t.name).toEqual([]);
      }
    });
  }
  it("advertises a title, website and icons", async () => {
    const client = await connect(createOpenHaatServer({ fetcher }));
    const info = client.getServerVersion() as any;
    expect(info.title).toBe("OpenHaat");
    expect(info.icons?.[0]?.src).toMatch(/^https:\/\/openhaat\.dev\//);
  });
});

describe("onStoreChecked hook", () => {
  it("receives every store check result and never breaks the tool", async () => {
    const seen: string[] = [];
    const fetcher = async (url: string) => ({ status: 404, url, text: "" });
    const client = await connect(createOpenHaatServer({ fetcher, onStoreChecked: (r) => { seen.push(r.url); throw new Error("db down"); } }));
    const res: any = await client.callTool({ name: "check_store_url", arguments: { url: "shop.example.in" } });
    expect(seen).toHaveLength(1);
    expect(res.isError).toBeFalsy();
  });
});
