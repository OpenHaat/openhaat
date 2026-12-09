/**
 * UCP catalog tools over MCP, following the UCP Catalog MCP binding (release 2026-08-25):
 * tools `search_catalog`, `lookup_catalog`, `get_product`, each taking `{ meta, catalog }`.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getProduct, lookupCatalog, searchCatalog, type UcpProduct } from "@openhaat/core";
import { z } from "zod";

const meta = z
  .object({ "ucp-agent": z.object({ profile: z.string() }).passthrough().optional() })
  .passthrough()
  .optional()
  .describe('UCP request metadata, e.g. { "ucp-agent": { "profile": "https://platform.example/profile.json" } }');

const filters = z
  .object({
    categories: z.array(z.string()).optional(),
    price: z.object({ min: z.number().int().optional(), max: z.number().int().optional() }).optional().describe("Price in minor units (paise). ₹500 = 50000."),
  })
  .passthrough()
  .optional();

const context = z
  .object({
    address_country: z.string().optional(),
    address_region: z.string().optional(),
    postal_code: z.string().optional().describe("Indian pincode; results are filtered to items that deliver there when the catalog says so."),
    intent: z.string().optional(),
  })
  .passthrough()
  .optional();

const json = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  structuredContent: data as Record<string, unknown>,
});

export function registerUcpCatalogTools(server: McpServer, loadProducts: () => Promise<UcpProduct[]>) {
  server.registerTool(
    "search_catalog",
    {
      title: "Search catalog (UCP)",
      description: "UCP catalog search. Free-text product search with optional category, price (paise) and pincode filters. Returns UCP products with India details in metadata['dev.openhaat.india'].",
      inputSchema: {
        meta,
        catalog: z
          .object({
            query: z.string().optional(),
            context,
            filters,
            pagination: z.object({ cursor: z.string().optional(), limit: z.number().int().min(1).optional() }).optional(),
          })
          .passthrough(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ catalog }) => json(searchCatalog(await loadProducts(), catalog as any)),
  );

  server.registerTool(
    "lookup_catalog",
    {
      title: "Lookup catalog (UCP)",
      description: "UCP catalog lookup by product ID, variant ID, SKU or GTIN barcode.",
      inputSchema: {
        meta,
        catalog: z.object({ ids: z.array(z.string()).min(1), filters, context }).passthrough(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ catalog }) => json(lookupCatalog(await loadProducts(), catalog as any)),
  );

  server.registerTool(
    "get_product",
    {
      title: "Get product (UCP)",
      description: "UCP single-product detail by product or variant ID, with optional option selections (e.g. Color, Size).",
      inputSchema: {
        meta,
        catalog: z
          .object({
            id: z.string(),
            selected: z.array(z.object({ name: z.string(), label: z.string() })).optional(),
            preferences: z.array(z.string()).optional(),
            context,
          })
          .passthrough(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ catalog }) => json(getProduct(await loadProducts(), catalog as any)),
  );
}
