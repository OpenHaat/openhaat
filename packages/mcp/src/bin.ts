#!/usr/bin/env node
/**
 * Local MCP server over stdio, for Claude Desktop, Cursor, Claude Code and other MCP clients.
 *
 *   openhaat-mcp                       OpenHaat tools (score, convert, check, template)
 *   openhaat-mcp --catalog file.xlsx   …plus UCP catalog tools serving that catalog
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Fetcher, UcpProduct } from "@openhaat/core";
import { createOpenHaatServer, loadUcpProducts, nodeFiles, registerUcpCatalogTools } from "./index.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const fetcher: Fetcher = async (url) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": "OpenHaatChecker/0.1 (+https://github.com/openhaat/openhaat)" } });
    const text = (await res.text()).slice(0, 3_000_000);
    return { status: res.status, url: res.url || url, contentType: res.headers.get("content-type") ?? undefined, text };
  } finally {
    clearTimeout(t);
  }
};

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  process.stderr.write("Usage: openhaat-mcp [--catalog <file.xlsx|.csv|.json>] [--store-name <name>]\n");
  process.exit(0);
}

const server = createOpenHaatServer({ fetcher, files: nodeFiles });
const catalogPath = arg("--catalog");
if (catalogPath) {
  const store = { name: arg("--store-name") ?? "My Store" };
  let cache: UcpProduct[] | undefined;
  registerUcpCatalogTools(server, async () => (cache ??= await loadUcpProducts(catalogPath, store)));
}
await server.connect(new StdioServerTransport());
