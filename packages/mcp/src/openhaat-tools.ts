/** OpenHaat tools for AI assistants: score and convert catalogs, check stores, get the template. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  buildSite, checkStoreUrl, readCsv, scoreCatalog, templateCsv, TEMPLATE_COLUMNS, toAcpProducts, toUcpProducts,
  type Catalog, type Fetcher, type StoreCheckResult, type TrustCheckResult, checkStoreTrust,
} from "@openhaat/core";
import { z } from "zod";

export interface FileAccess {
  loadCatalog(path: string): Promise<Catalog>;
  writeSite(dir: string, files: Map<string, string>): Promise<string>;
}

export interface OpenHaatToolOptions {
  /**
   * Local file access (stdio use on the user's own machine). Leave undefined on a public server.
   * Injected so this module has no Node-only imports and also runs on Cloudflare Workers.
   */
  files?: FileAccess;
  fetcher: Fetcher;
  /** Max CSV size accepted inline, in characters. */
  maxCsvChars?: number;
  /** Called after every store check, e.g. to save the result. Errors here never fail the tool call. */
  onStoreChecked?: (result: StoreCheckResult) => void | Promise<void>;
  /** Called after every trust check. Errors here never fail the tool call. */
  onTrustChecked?: (result: TrustCheckResult) => void | Promise<void>;
}

const text = (data: unknown) => ({
  content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
});
const errorText = (msg: string) => ({ content: [{ type: "text" as const, text: msg }], isError: true });

export function registerOpenHaatTools(server: McpServer, opts: OpenHaatToolOptions) {
  const files = opts.files;
  const allowFiles = !!files;
  const max = opts.maxCsvChars ?? 2_000_000;
  const source = {
    csv: z.string().optional().describe("The product catalog as CSV text. The first row must be column names (e.g. name, sku, mrp, price, gtin, hsn, net_quantity). Column names are matched loosely, so marketplace and Tally exports work. Provide this or `path`."),
    ...(allowFiles ? { path: z.string().optional().describe("Absolute or relative path to a local catalog file (.xlsx, .csv, .tsv or .json) on this machine. Provide this or `csv`.") } : {}),
  };
  async function load(args: { csv?: string; path?: string }): Promise<Catalog | string> {
    if (args.csv) return args.csv.length > max ? `CSV is larger than ${max} characters.` : readCsv(args.csv);
    if (files && args.path) return files.loadCatalog(args.path);
    return allowFiles ? "Provide `csv` text or a local file `path`." : "Provide the catalog as `csv` text.";
  }

  server.registerTool(
    "score_catalog",
    {
      title: "Score catalog readiness",
      description: "Scores how ready a product catalog is for AI shopping agents (0–100) and lists fixes: missing MRP, invalid barcodes, selling price above MRP, missing FSSAI for food, missing net quantity or country of origin, and more. Built for Indian catalogs.",
      inputSchema: { ...source, store_name: z.string().optional().describe("Store or brand name, used in the report and to fill missing seller details. Optional.") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args: any) => {
      const cat = await load(args).catch((e: Error) => e.message);
      if (typeof cat === "string") return errorText(cat);
      const res = scoreCatalog(cat, args.store_name ? { name: args.store_name } : undefined);
      return text({
        score: res.score,
        grade: res.grade,
        rows: res.itemCount,
        products: res.productCount,
        categories: res.categories,
        issues: res.issues.slice(0, 40).map((i) => ({ ...i, rows: i.rows.slice(0, 20), affectedRows: i.rows.length })),
        unusedColumns: Object.entries(cat.columnMap).filter(([, f]) => !f).map(([h]) => h),
      });
    },
  );

  server.registerTool(
    "convert_catalog",
    {
      title: "Convert catalog to agent-ready formats",
      description: allowFiles
        ? "Converts a catalog into UCP products, an ACP product feed and India details. With `out_dir`, writes a complete static site (product pages with schema.org JSON-LD, feeds, llms.txt, sitemap)."
        : "Converts a catalog into UCP products and an ACP product feed with India details (MRP, HSN, FSSAI, net quantity, delivery pincodes).",
      inputSchema: {
        ...source,
        store_name: z.string().describe("Store or brand name. Written into every product as the seller."),
        base_url: z.string().url().optional().describe("Public https URL where the product pages will be hosted, e.g. https://shop.example.in. Used to build product links. Optional."),
        format: z.enum(["ucp", "acp", "both"]).default("both").describe("Which output to return: \"ucp\" (Universal Commerce Protocol products), \"acp\" (Agentic Commerce Protocol feed) or \"both\". Default: both."),
        ...(allowFiles ? { out_dir: z.string().optional().describe("Local folder to write a complete static site into (product pages, feeds, llms.txt, sitemap). If omitted, the data is returned instead of written.") } : {}),
      },
      annotations: { readOnlyHint: !allowFiles, openWorldHint: false },
    },
    async (args: any) => {
      const cat = await load(args).catch((e: Error) => e.message);
      if (typeof cat === "string") return errorText(cat);
      const store = { name: args.store_name };
      const base = args.base_url?.replace(/\/+$/, "");
      if (files && args.out_dir) {
        const site = buildSite(cat, { store, baseUrl: base });
        const out = await files.writeSite(args.out_dir, site);
        return text(`Wrote ${site.size} files to ${out}. Host the folder on any static host. Score: ${scoreCatalog(cat, store).score}/100.`);
      }
      const productUrl = base ? (i: { id: string }) => `${base}/p/${encodeURIComponent(i.id.toLowerCase())}.html` : undefined;
      const out: Record<string, unknown> = {};
      if (args.format !== "acp") out.ucp_products = toUcpProducts(cat, { store, productUrl });
      if (args.format !== "ucp") out.acp_feed = toAcpProducts(cat, { store, productUrl });
      return text(out);
    },
  );

  server.registerTool(
    "check_store_url",
    {
      title: "Check a store website",
      description: "Checks how readable a live store website is for AI shopping agents: schema.org Product data, GTINs, UCP profile, ACP discovery, llms.txt, robots.txt rules for AI agents, sitemap. Returns a 0–100 score with fixes.",
      inputSchema: { url: z.string().describe("The store's website address, with or without https://, e.g. mystore.in or https://www.mystore.in/products/tea. A homepage or a product page both work.") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }: { url: string }) => {
      try {
        const result = await checkStoreUrl(url, opts.fetcher);
        try {
          await opts.onStoreChecked?.(result);
        } catch {
          /* saving is best effort */
        }
        return text(result);
      } catch (e) {
        return errorText(`Could not check ${url}: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "check_store_trust",
    {
      title: "Check a store's trust signals",
      description:
        "Lists verifiable trust signals for an online store before recommending it: domain age, HTTPS, return/refund, shipping, privacy and terms pages, contact details, business address, registered company name or GSTIN (with check-digit validation), grievance officer (expected of Indian e-commerce sites), discount levels (Shopify) and lookalike domains of known Indian brands. Reports evidence only; a missing signal is a reason to look closer, not proof that a store is fake.",
      inputSchema: { url: z.string().describe("The store's website address, with or without https://, e.g. mystore.in. A homepage or any page of the store works.") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }: { url: string }) => {
      try {
        const result = await checkStoreTrust(url, opts.fetcher);
        try {
          await opts.onTrustChecked?.(result);
        } catch {
          /* saving is best effort */
        }
        return text(result);
      } catch (e) {
        return errorText(`Could not check ${url}: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "get_catalog_template",
    {
      title: "Get catalog template",
      description: "Returns the recommended OpenHaat catalog columns as CSV with one example row, for sellers starting from scratch.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => text({ columns: TEMPLATE_COLUMNS, csv: templateCsv(true) }),
  );
}
