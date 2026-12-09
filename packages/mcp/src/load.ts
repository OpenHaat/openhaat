import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { readCsv, readRecords, readRows, toUcpProducts, type Catalog, type StoreInfo, type UcpProduct } from "@openhaat/core";
import { readSheet } from "read-excel-file/node";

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

/** True if the JSON looks like an exported UCP feed ({ products: [{ id, variants }] }). */
export function isUcpFeed(data: any): data is { products: UcpProduct[] } {
  return !!data && Array.isArray(data.products) && data.products.every((p: any) => p && typeof p.id === "string" && Array.isArray(p.variants));
}

/** Loads UCP products from a UCP feed JSON or converts a raw catalog file. */
export async function loadUcpProducts(path: string, store: StoreInfo): Promise<UcpProduct[]> {
  if (extname(path).toLowerCase() === ".json") {
    const data = JSON.parse(await readFile(path, "utf8"));
    if (isUcpFeed(data)) return data.products;
  }
  return toUcpProducts(await loadCatalogFile(path), { store });
}
