/** OpenHaat tools for AI assistants: score and convert catalogs, check stores, get the template. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  buildSite, checkStoreUrl, readCsv, scoreCatalog, templateCsv, TEMPLATE_COLUMNS, toAcpProducts, toUcpProducts,
  type Catalog, type Fetcher,
} from "@openhaat/core";
import { z } from "zod";
import { loadCatalogFile } from "./load.js";

export interface OpenHaatToolOptions {
  /** Allow reading and writing local files (stdio use on the user's own machine). Never enable on a public server. */
  allowFiles: boolean;
  fetcher: Fetcher;
  /** Max CSV size accepted inline, in characters. */
  maxCsvChars?: number;
}

const text = (data: unknown) => ({
  content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
});
const errorText = (msg: string) => ({ content: [{ type: "text" as const, text: msg }], isError: true });

export function registerOpenHaatTools(server: McpServer, opts: OpenHaatToolOptions) {
  const max = opts.maxCsvChars ?? 2_000_000;
  const source = {
    csv: z.string().optional().describe("Catalog as CSV text (first row = column names)."),
    ...(opts.allowFiles ? { path: z.string().optional().describe("Path to a local .xlsx, .csv or .json catalog file.") } : {}),
  };
  async function load(args: { csv?: string; path?: string }): Promise<Catalog | string> {
    if (args.csv) return args.csv.length > max ? `CSV is larger than ${max} characters.` : readCsv(args.csv);
    if (opts.allowFiles && args.path) return loadCatalogFile(resolve(args.path));
    return opts.allowFiles ? "Provide `csv` text or a local file `path`." : "Provide the catalog as `csv` text.";
  }

  server.registerTool(
    "score_catalog",
    {
      title: "Score catalog readiness",
      description: "Scores how ready a product catalog is for AI shopping agents (0–100) and lists fixes: missing MRP, invalid barcodes, selling price above MRP, missing FSSAI for food, missing net quantity or country of origin, and more. Built for Indian catalogs.",
      inputSchema: { ...source, store_name: z.string().optional() },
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
      description: opts.allowFiles
        ? "Converts a catalog into UCP products, an ACP product feed and India details. With `out_dir`, writes a complete static site (product pages with schema.org JSON-LD, feeds, llms.txt, sitemap)."
        : "Converts a catalog into UCP products and an ACP product feed with India details (MRP, HSN, FSSAI, net quantity, delivery pincodes).",
      inputSchema: {
        ...source,
        store_name: z.string().describe("Store name."),
        base_url: z.string().url().optional().describe("Public URL where product pages will be hosted."),
        format: z.enum(["ucp", "acp", "both"]).default("both"),
        ...(opts.allowFiles ? { out_dir: z.string().optional().describe("Write a static site to this folder.") } : {}),
      },
      annotations: { readOnlyHint: !opts.allowFiles, openWorldHint: false },
    },
    async (args: any) => {
      const cat = await load(args).catch((e: Error) => e.message);
      if (typeof cat === "string") return errorText(cat);
      const store = { name: args.store_name };
      const base = args.base_url?.replace(/\/+$/, "");
      if (opts.allowFiles && args.out_dir) {
        const files = buildSite(cat, { store, baseUrl: base });
        const out = resolve(args.out_dir);
        for (const [p, content] of files) {
          await mkdir(dirname(join(out, p)), { recursive: true });
          await writeFile(join(out, p), content);
        }
        return text(`Wrote ${files.size} files to ${out}. Host the folder on any static host. Score: ${scoreCatalog(cat, store).score}/100.`);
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
      inputSchema: { url: z.string().describe("Store URL, e.g. mystore.in") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }: { url: string }) => {
      try {
        return text(await checkStoreUrl(url, opts.fetcher));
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
