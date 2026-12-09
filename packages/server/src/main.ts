/**
 * OpenHaat server.
 *
 * Environment:
 *   PORT            default 8787
 *   PUBLIC_URL      public base URL, e.g. https://openhaat.dev (default http://localhost:PORT)
 *   WEB_DIR         built website folder (default ../web/dist next to this package)
 *   DEMO_CATALOG    CSV for the /demo store (default examples/grocery.csv in the repo)
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { safeFetcher } from "./safe-fetch.js";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, "");
const webDir = process.env.WEB_DIR ?? resolve(here, "../../web/dist");
const demoPath = process.env.DEMO_CATALOG ?? resolve(here, "../../../examples/grocery.csv");

const app = createApp({
  publicUrl,
  webDir: existsSync(webDir) ? webDir : undefined,
  demoCatalogCsv: existsSync(demoPath) ? readFileSync(demoPath, "utf8") : undefined,
  checkFetcher: safeFetcher({ allowHttp: true }),
  feedFetcher: safeFetcher({ allowHttp: false, maxBytes: 10_000_000 }),
});

createServer(app).listen(port, () => {
  console.log(`OpenHaat server on ${publicUrl}`);
  console.log(`  website      ${publicUrl}/`);
  console.log(`  store check  ${publicUrl}/api/check?url=example.com`);
  console.log(`  MCP tools    ${publicUrl}/mcp`);
  console.log(`  UCP catalog  ${publicUrl}/ucp/mcp?feed=<feed url>`);
  console.log(`  demo store   ${publicUrl}/demo/  (UCP profile: ${publicUrl}/demo/.well-known/ucp)`);
});
