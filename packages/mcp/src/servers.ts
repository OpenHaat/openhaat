/** Server factories with no Node-only imports (safe for Cloudflare Workers and browsers). */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Fetcher, UcpProduct } from "@openhaat/core";
import { registerOpenHaatTools, type FileAccess, type OpenHaatToolOptions } from "./openhaat-tools.js";
import { registerUcpCatalogTools } from "./ucp-tools.js";

/** Shown by MCP clients that display server icons. */
export const ICONS = [
  { src: "https://openhaat.dev/icon-512.png", mimeType: "image/png", sizes: ["512x512"] },
  { src: "https://openhaat.dev/favicon.svg", mimeType: "image/svg+xml", sizes: ["any"] },
];

export const VERSION = "0.2.1";

/** MCP server with the OpenHaat tools (score, convert, check, template). Pass `files` only for local use. */
export function createOpenHaatServer(opts: { fetcher: Fetcher; files?: FileAccess; onStoreChecked?: OpenHaatToolOptions["onStoreChecked"]; onTrustChecked?: OpenHaatToolOptions["onTrustChecked"] }): McpServer {
  const server = new McpServer({ name: "openhaat", title: "OpenHaat", version: VERSION, websiteUrl: "https://openhaat.dev", icons: ICONS }, {
    instructions: "OpenHaat helps Indian merchants become readable by AI shopping agents. Use score_catalog to find problems in a product catalog, convert_catalog to produce UCP/ACP data, check_store_url to audit a live store for AI-agent readiness, and check_store_trust to see verifiable trust signals before recommending an unfamiliar store.",
  });
  registerOpenHaatTools(server, opts);
  return server;
}

/** MCP server exposing a catalog through the UCP catalog tools (search_catalog, lookup_catalog, get_product). */
export function createUcpCatalogServer(loadProducts: () => Promise<UcpProduct[]>, name = "openhaat-ucp-catalog"): McpServer {
  const server = new McpServer({ name, version: VERSION }, {
    instructions: "UCP catalog for an Indian merchant. Prices are in paise (minor units of INR). India details (MRP, net quantity, FSSAI, veg/non-veg, delivery pincodes, COD, returns) are in each variant's metadata['dev.openhaat.india']. Pass context.postal_code to filter by delivery pincode.",
  });
  registerUcpCatalogTools(server, loadProducts);
  return server;
}

export { registerOpenHaatTools, type FileAccess, type OpenHaatToolOptions } from "./openhaat-tools.js";
export { registerUcpCatalogTools } from "./ucp-tools.js";

/** True if the JSON looks like an exported UCP feed ({ products: [{ id, variants }] }). */
export function isUcpFeed(data: any): data is { products: UcpProduct[] } {
  return !!data && Array.isArray(data.products) && data.products.every((p: any) => p && typeof p.id === "string" && Array.isArray(p.variants));
}
