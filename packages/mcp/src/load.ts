import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { readCsv, readRecords, readRows, toUcpProducts, type Catalog, type StoreInfo, type UcpProduct } from "@openhaat/core";
import { readSheet } from "read-excel-file/node";
import type { FileAccess } from "./openhaat-tools.js";

export async function loadCatalogFile(path: string): Promise<Catalog> {
  const ext = extname(path).toLowerCase();
  if (ext === ".xlsx" || ext === ".xlsm") return readRows((await readSheet(path)) as unknown[][]);
  const text = await readFile(path, "utf8");
  if (ext === ".json") {
    const data = JSON.parse(text);
    const records = Array.isArray(data) ? data : data.products;
    if (!Array.isArray(records)) throw new Error("JSON must be an array of products or { products: [...] }.");
    return readRecords(records);
  }
  return readCsv(text);
}

import { isUcpFeed } from "./servers.js";
export { isUcpFeed };

/** Loads UCP products from a UCP feed JSON or converts a raw catalog file. */
export async function loadUcpProducts(path: string, store: StoreInfo): Promise<UcpProduct[]> {
  if (extname(path).toLowerCase() === ".json") {
    const data = JSON.parse(await readFile(path, "utf8"));
    if (isUcpFeed(data)) return data.products;
  }
  return toUcpProducts(await loadCatalogFile(path), { store });
}

/** Local file access for the stdio MCP server. */
export const nodeFiles: FileAccess = {
  loadCatalog: (path) => loadCatalogFile(resolve(path)),
  async writeSite(dir, files) {
    const out = resolve(dir);
    for (const [p, content] of files) {
      await mkdir(dirname(join(out, p)), { recursive: true });
      await writeFile(join(out, p), content);
    }
    return out;
  },
};
