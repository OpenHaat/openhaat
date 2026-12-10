/**
 * UCP catalog tools over MCP, following the UCP Catalog MCP binding (release 2026-08-25):
 * tools `search_catalog`, `lookup_catalog`, `get_product`, each taking `{ meta, catalog }`.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getProduct, lookupCatalog, searchCatalog, type UcpProduct } from "@openhaat/core";
import { z } from "zod";

const meta = z
  .object({
    "ucp-agent": z
      .object({ profile: z.string().describe("URL of the calling agent platform's UCP profile.") })
      .passthrough()
      .optional()
      .describe("Identifies the calling AI agent platform."),
  })
  .passthrough()
  .optional()
  .describe('UCP request metadata, e.g. { "ucp-agent": { "profile": "https://platform.example/profile.json" } }');

const filters = z
  .object({
    categories: z.array(z.string()).optional().describe("Only return products in these categories (any match)."),
    price: z
      .object({
        min: z.number().int().optional().describe("Minimum price in paise (₹500 = 50000)."),
        max: z.number().int().optional().describe("Maximum price in paise (₹500 = 50000)."),
      })
      .optional()
      .describe("Price range in minor units (paise). ₹500 = 50000."),
  })
  .passthrough()
  .optional()
  .describe("Optional filters: categories and price range.");

const context = z
  .object({
    address_country: z.string().optional().describe("Buyer's country as an ISO 3166-1 alpha-2 code, e.g. IN."),
    address_region: z.string().optional().describe("Buyer's state or region, e.g. Karnataka."),
    postal_code: z.string().optional().describe("Buyer's 6-digit Indian pincode; results are filtered to items that deliver there when the catalog says so."),
    intent: z.string().optional().describe("Free-text description of what the buyer is trying to do, e.g. \"gift for a coffee lover under ₹1000\"."),
  })
  .passthrough()
  .optional()
  .describe("Optional buyer context used for delivery and relevance.");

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
            query: z.string().optional().describe("Free-text search, e.g. \"masala chai 250g\". Omit to browse."),
            context,
            filters,
            pagination: z
              .object({
                cursor: z.string().optional().describe("Cursor from the previous response's pagination, to get the next page."),
                limit: z.number().int().min(1).optional().describe("Maximum number of products to return."),
              })
              .optional()
              .describe("Paging controls."),
          })
          .passthrough()
          .describe("The search request: query, filters, buyer context and paging."),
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
        catalog: z
          .object({ ids: z.array(z.string()).min(1).describe("Product IDs, variant IDs, SKUs or GTIN barcodes to look up."), filters, context })
          .passthrough()
          .describe("The lookup request."),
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
            id: z.string().describe("Product ID or variant ID."),
            selected: z
              .array(
                z.object({
                  name: z.string().describe("Option name, e.g. Size."),
                  label: z.string().describe("Chosen value, e.g. 500 g."),
                }),
              )
              .optional()
              .describe("Option values the buyer has chosen, to pick the matching variant."),
            preferences: z.array(z.string()).optional().describe("Option names in priority order, used when a selection has no exact match."),
            context,
          })
          .passthrough()
          .describe("The product request."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ catalog }) => json(getProduct(await loadProducts(), catalog as any)),
  );
}
