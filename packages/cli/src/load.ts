import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { readCsv, readRecords, readRows, type Catalog } from "@openhaat/core";
import { readSheet } from "read-excel-file/node";

/** Loads a catalog from .csv, .tsv, .txt, .xlsx or .json (array of objects or { products: [...] }). */
export async function loadCatalog(path: string, sheet?: string): Promise<Catalog> {
  const ext = extname(path).toLowerCase();
  if (ext === ".xlsx" || ext === ".xlsm") {
    const rows = await readSheet(path, sheet ? (/^\d+$/.test(sheet) ? Number(sheet) : sheet) : undefined as any);
    return readRows(rows as unknown[][]);
  }
  if (ext === ".xls") {
    throw new Error("Old .xls files are not supported. Open the file in Excel or Google Sheets and save it as .xlsx or .csv.");
  }
  const text = await readFile(path, "utf8");
  if (ext === ".json") {
    const data = JSON.parse(text);
    const records = Array.isArray(data) ? data : Array.isArray(data.products) ? data.products : null;
    if (!records) throw new Error("JSON must be an array of product objects or { \"products\": [...] }.");
    return readRecords(records);
  }
  return readCsv(text);
}
