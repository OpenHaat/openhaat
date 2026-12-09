import type { Catalog, CatalogItem, ScoreCategory, ScoreResult, StoreInfo } from "./types.js";
import { isValidFssai, isValidGtin, isValidHsn, validateCatalog } from "./validate.js";
import { groupItems } from "./group.js";

type Check = (i: CatalogItem) => boolean | null; // null = not applicable

const CATEGORIES: { key: string; label: string; weight: number; checks: Check[] }[] = [
  {
    key: "basics", label: "Basics (name, price, ID)", weight: 25,
    checks: [
      (i) => !!i.title && i.title.length <= 150,
      (i) => !!i.price || !!i.mrp,
      (i) => !(i.price && i.mrp && i.price.amount > i.mrp.amount),
      (i) => !!(i.sku || i.id) && !i.id.startsWith("item-"),
    ],
  },
  {
    key: "content", label: "Product content", weight: 20,
    checks: [
      (i) => !!i.description && i.description.length >= 40,
      (i) => i.images.length > 0,
      (i) => !!i.category,
      (i) => !!i.brand,
      (i) => !!i.url,
    ],
  },
  {
    key: "identifiers", label: "Identifiers (GTIN, HSN)", weight: 15,
    checks: [
      (i) => !!i.gtin && isValidGtin(i.gtin),
      (i) => !!i.hsnCode && isValidHsn(i.hsnCode),
    ],
  },
  {
    key: "india", label: "India essentials (MRP, origin, quantity, FSSAI)", weight: 20,
    checks: [
      (i) => !!i.mrp,
      (i) => !!i.countryOfOrigin,
      (i) => !!i.netQuantity,
      (i) => !!(i.manufacturer || i.packer || i.importer),
      (i) => (i.isFood ? !!i.fssaiLicense && isValidFssai(i.fssaiLicense) : null),
      (i) => (i.isFood ? !!i.vegStatus : null),
    ],
  },
  {
    key: "fulfilment", label: "Stock, delivery and returns", weight: 20,
    checks: [
      (i) => !!i.availability,
      (i) => !!i.allIndia || !!i.serviceablePincodes?.length,
      (i) => i.returnWindowDays !== undefined || !!i.returnPolicyUrl || !!i.returnType,
      (i) => i.codAvailable !== undefined,
    ],
  },
];

/** Scores how ready a catalog is for AI shopping agents (0–100). */
export function scoreCatalog(catalog: Catalog, store?: StoreInfo): ScoreResult {
  const issues = validateCatalog(catalog, store);
  const items = catalog.items;
  const categories: ScoreCategory[] = CATEGORIES.map((c) => {
    let pass = 0;
    let total = 0;
    for (const item of items) {
      for (const check of c.checks) {
        const r = check(item);
        if (r === null) continue;
        total++;
        if (r) pass++;
      }
    }
    return { key: c.key, label: c.label, weight: c.weight, score: total ? Math.round((pass / total) * 100) : 0 };
  });
  const weightSum = categories.reduce((s, c) => s + c.weight, 0);
  let score = items.length ? Math.round(categories.reduce((s, c) => s + c.score * c.weight, 0) / weightSum) : 0;
  // Hard errors (e.g. price above MRP) cost extra, up to 15 points.
  const errorRows = new Set(issues.filter((i) => i.severity === "error").flatMap((i) => i.rows));
  if (items.length && errorRows.size) score = Math.max(0, score - Math.min(15, Math.ceil((errorRows.size / items.length) * 30)));
  const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";
  return { score, grade, categories, issues, itemCount: items.length, productCount: groupItems(items).length };
}
