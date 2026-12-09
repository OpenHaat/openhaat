import Papa from "papaparse";
import { detectColumns, type Field } from "./columns.js";
import {
  cleanText, isBlank, parseAvailability, parseBool, parseCountry, parseDigits, parseInteger, parseList,
  parseMoney, parseParty, parsePercent, parsePincodes, parseQuantity, parseUrl, parseVeg,
} from "./parse.js";
import type { Catalog, CatalogItem, Issue } from "./types.js";

export interface ReadOptions {
  currency?: string;
  /** Force a header -> field mapping, overriding detection. */
  columnMap?: Record<string, Field | null>;
}

/** Reads CSV text (comma, semicolon or tab separated). */
export function readCsv(text: string, opts: ReadOptions = {}): Catalog {
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: "greedy" });
  return readRows(parsed.data as unknown[][], opts);
}

/**
 * Reads a sheet given as rows of cells (first matching row is the header).
 * Use this with any spreadsheet reader, e.g. read-excel-file.
 */
export function readRows(rows: unknown[][], opts: ReadOptions = {}): Catalog {
  const headerIndex = findHeaderRow(rows);
  if (headerIndex < 0) {
    return {
      items: [],
      columnMap: {},
      parseIssues: [{
        severity: "error", code: "no_header", rows: [],
        message: "Could not find a header row with column names like 'Product Name' and 'Price'.",
        fix: "Make sure the first row of your sheet has column names. Run `openhaat init` for a template.",
      }],
    };
  }
  const headers = (rows[headerIndex] ?? []).map((h, i) => (isBlank(h) ? `Column ${i + 1}` : String(h).trim()));
  const detected = { ...detectColumns(headers), ...(opts.columnMap ?? {}) };
  const records: Record<string, unknown>[] = [];
  for (const r of rows.slice(headerIndex + 1)) {
    if (!r || r.every((c) => isBlank(c))) continue;
    const rec: Record<string, unknown> = {};
    headers.forEach((h, i) => (rec[h] = r[i]));
    records.push(rec);
  }
  return buildCatalog(records, headers, detected, opts.currency ?? "INR");
}

/** Reads already-keyed records, e.g. from JSON. */
export function readRecords(records: Record<string, unknown>[], opts: ReadOptions = {}): Catalog {
  const headers = Array.from(new Set(records.flatMap((r) => Object.keys(r))));
  const detected = { ...detectColumns(headers), ...(opts.columnMap ?? {}) };
  return buildCatalog(records, headers, detected, opts.currency ?? "INR");
}

function findHeaderRow(rows: unknown[][]): number {
  const limit = Math.min(rows.length, 15);
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < limit; i++) {
    const cells = (rows[i] ?? []).filter((c) => !isBlank(c)).map(String);
    if (cells.length < 2) continue;
    const map = detectColumns(cells);
    const fields = new Set(Object.values(map).filter(Boolean));
    const score = fields.size + (fields.has("title") ? 2 : 0) + (fields.has("price") || fields.has("mrp") ? 2 : 0);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return bestScore >= 3 ? best : -1;
}

const FOOD_HINT = /\b(food|grocery|groceries|snack|snacks|beverage|beverages|tea|coffee|spice|spices|masala|atta|flour|rice|dal|pulses|oil|ghee|sweets|mithai|namkeen|biscuit|biscuits|chocolate|honey|jam|pickle|achar|juice|dairy|milk|paneer|dry fruits|nuts|cereal|noodles|sauce|ketchup|edible|organic food)\b/i;

const NON_FOOD_HINT = /\b(hair|face|skin|body|soap|shampoo|conditioner|massage|essential oil|lotion|face cream|serum|cosmetic|beauty|engine|lubricant|machine|lamp|diya|candle|pooja|puja|incense|agarbatti|pet|dog|cat|toy|kids wear|apparel|clothing|kurta|saree)\b/i;

function buildCatalog(
  records: Record<string, unknown>[],
  headers: string[],
  map: Record<string, Field | null>,
  currency: string,
): Catalog {
  const issues = new Map<string, Issue>();
  const note = (code: string, row: number, i: Omit<Issue, "rows" | "code">) => {
    const key = `${code}:${i.field ?? ""}`;
    const existing = issues.get(key);
    if (existing) existing.rows.push(row);
    else issues.set(key, { ...i, code, rows: [row] });
  };
  const byField = (field: Field) => headers.filter((h) => map[h] === field);
  const items: CatalogItem[] = [];
  const seenIds = new Map<string, number>();

  records.forEach((rec, idx) => {
    const row = idx + 1;
    const get = (field: Field): unknown => {
      for (const h of byField(field)) if (!isBlank(rec[h])) return rec[h];
      return undefined;
    };
    const unparsed: Record<string, string> = {};
    const keep = (field: Field, raw: unknown) => {
      if (!isBlank(raw)) unparsed[field] = String(raw);
    };

    const title = cleanText(get("title"));
    const sku = cleanText(get("sku"));
    let id = cleanText(get("id")) ?? sku;
    if (!id) {
      id = slugify(title ?? `item-${row}`) || `item-${row}`;
      note("generated_id", row, {
        severity: "info", field: "id",
        message: "No product ID or SKU column; an ID was generated from the title.",
        fix: "Add a stable 'SKU' or 'Product ID' column so agents can refer to items reliably.",
      });
    }
    if (seenIds.has(id)) {
      const n = (seenIds.get(id) ?? 1) + 1;
      seenIds.set(id, n);
      note("duplicate_id", row, {
        severity: "warning", field: "id",
        message: `Duplicate ID '${id}'. A suffix was added.`,
        fix: "Give every row its own unique SKU or Product ID.",
      });
      id = `${id}-${n}`;
    } else seenIds.set(id, 1);

    const priceRaw = get("price");
    const mrpRaw = get("mrp");
    const price = parseMoney(priceRaw, currency);
    const mrp = parseMoney(mrpRaw, currency);
    if (priceRaw !== undefined && !price) keep("price", priceRaw);
    if (mrpRaw !== undefined && !mrp) keep("mrp", mrpRaw);

    const gtinRaw = get("gtin");
    // Excel stores codes as numbers and drops leading zeros: restore them where the length makes it unambiguous.
    const gtin = padTo(parseDigits(gtinRaw), { 7: 8, 11: 12 });
    if (gtinRaw !== undefined && !gtin) keep("gtin", gtinRaw);
    const hsnRaw = get("hsnCode");
    const hsnCode = padTo(parseDigits(hsnRaw), { 3: 4, 5: 6, 7: 8 });
    if (hsnRaw !== undefined && !hsnCode) keep("hsnCode", hsnRaw);
    const fssaiRaw = get("fssaiLicense");
    const fssaiLicense = parseDigits(fssaiRaw);
    if (fssaiRaw !== undefined && !fssaiLicense) keep("fssaiLicense", fssaiRaw);

    const qtyRaw = get("netQuantity");
    const netQuantity = parseQuantity(qtyRaw, get("netQuantityUnit"));
    if (qtyRaw !== undefined && !netQuantity) keep("netQuantity", qtyRaw);

    const countryRaw = get("countryOfOrigin");
    const countryOfOrigin = parseCountry(countryRaw);
    if (countryRaw !== undefined && !countryOfOrigin) keep("countryOfOrigin", countryRaw);

    const stockRaw = get("stockQuantity");
    const stockQuantity = parseInteger(stockRaw);
    let availability = parseAvailability(get("availability"));
    if (!availability && stockQuantity !== undefined) {
      availability = stockQuantity <= 0 ? "out_of_stock" : stockQuantity <= 5 ? "limited_stock" : "in_stock";
    }

    const pins = parsePincodes(get("serviceablePincodes"));
    if (pins.invalid.length) keep("serviceablePincodes", pins.invalid.join(", "));
    const allIndia = parseBool(get("allIndia")) ?? (pins.allIndia || undefined);

    const images = byField("image")
      .flatMap((h) => parseList(rec[h]))
      .map(parseUrl)
      .filter((u): u is string => !!u);

    const category = cleanText(get("category"));
    const description = cleanText(get("description"));
    const fssaiOrVeg = !!fssaiLicense || get("vegStatus") !== undefined;
    const foodText = `${category ?? ""} ${title ?? ""}`;
    const isFood = parseBool(get("isFood")) ?? (fssaiOrVeg || (FOOD_HINT.test(foodText) && !NON_FOOD_HINT.test(foodText)));

    const returnWindowDays = parseInteger(get("returnWindowDays"));
    const returnTypeRaw = cleanText(get("returnType"))?.toLowerCase();
    const returnType = returnTypeRaw?.includes("replace")
      ? "replacement"
      : returnTypeRaw && /no|none|non/.test(returnTypeRaw)
        ? "none"
        : returnTypeRaw || returnWindowDays !== undefined
          ? returnWindowDays === 0 ? "none" : "return"
          : undefined;

    const shipsFrom = parseDigits(get("shipsFromPincode"));
    const careEmail = cleanText(get("consumerCareEmail"));
    const carePhone = cleanText(get("consumerCarePhone"));
    const careAddress = cleanText(get("consumerCareAddress"));

    items.push({
      row,
      id,
      groupId: cleanText(get("groupId")),
      sku,
      title: title ?? "",
      productTitle: cleanText(get("productTitle")),
      description,
      brand: cleanText(get("brand")),
      category,
      url: parseUrl(get("url")),
      images,
      price,
      mrp,
      availability,
      stockQuantity,
      gtin,
      hsnCode,
      gstRate: parsePercent(get("gstRate")),
      countryOfOrigin,
      netQuantity,
      manufacturer: parseParty(get("manufacturer"), get("manufacturerAddress")),
      packer: parseParty(get("packer"), get("packerAddress")),
      importer: parseParty(get("importer"), get("importerAddress")),
      marketedBy: parseParty(get("marketedBy")),
      consumerCare: careEmail || carePhone || careAddress ? { email: careEmail, phone: carePhone, address: careAddress } : undefined,
      fssaiLicense,
      vegStatus: parseVeg(get("vegStatus")),
      shelfLife: cleanText(get("shelfLife")),
      isFood,
      color: cleanText(get("color")),
      size: cleanText(get("size")),
      material: cleanText(get("material")),
      allIndia,
      serviceablePincodes: pins.pincodes.length ? pins.pincodes : undefined,
      shipsFromPincode: shipsFrom && /^[1-9]\d{5}$/.test(shipsFrom) ? shipsFrom : undefined,
      dispatchDays: parseInteger(get("dispatchDays")),
      codAvailable: parseBool(get("codAvailable")),
      returnType,
      returnWindowDays,
      returnPolicyUrl: parseUrl(get("returnPolicyUrl")),
      tags: byField("tags").flatMap((h) => parseList(rec[h])),
      unparsed,
    });

    for (const [field, raw] of Object.entries(unparsed)) {
      note("unparsed_value", row, {
        severity: "warning", field,
        message: `Could not understand ${field} value '${raw.slice(0, 40)}'.`,
        fix: hintFor(field),
      });
    }
  });

  return { items, columnMap: map, parseIssues: Array.from(issues.values()) };
}

function hintFor(field: string): string {
  switch (field) {
    case "price":
    case "mrp": return "Use plain numbers like 1299 or ₹1,299.00.";
    case "gtin": return "Use the full barcode number (8, 12, 13 or 14 digits). Format the column as Text in Excel so it is not shortened.";
    case "hsnCode": return "Use a 4, 6 or 8 digit HSN code, digits only.";
    case "fssaiLicense": return "Use the 14-digit FSSAI licence number, digits only.";
    case "netQuantity": return "Write quantity with a unit, e.g. 500 g, 1 kg, 250 ml, 6 pcs.";
    case "countryOfOrigin": return "Write the country name (India) or 2-letter code (IN).";
    case "serviceablePincodes": return "Use 6-digit pincodes separated by commas, ranges like 560001-560099, or 'All India'.";
    default: return "Check the value format.";
  }
}

function padTo(d: string | undefined, lengths: Record<number, number>): string | undefined {
  if (!d) return d;
  const target = lengths[d.length];
  return target ? d.padStart(target, "0") : d;
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
