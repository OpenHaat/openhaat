import type { Catalog, CatalogItem, Issue, StoreInfo } from "./types.js";

/** GS1 check digit test for GTIN-8/12/13/14. */
export function isValidGtin(gtin: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(gtin)) return false;
  const digits = gtin.split("").map(Number);
  const check = digits.pop()!;
  let sum = 0;
  digits.reverse().forEach((d, i) => (sum += d * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === check;
}

export const isValidHsn = (s: string) => /^\d{4}(\d{2}){0,2}$/.test(s);
export const isValidFssai = (s: string) => /^\d{14}$/.test(s);
export const isValidPincode = (s: string) => /^[1-9]\d{5}$/.test(s);
export const isValidGstin = (s: string) => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s);

/** GST slabs in common use (percent). Others are flagged as warnings only. */
export const COMMON_GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

interface Rule {
  code: string;
  severity: Issue["severity"];
  field?: string;
  message: string;
  fix: string;
  test: (i: CatalogItem) => boolean; // true = problem
}

const RULES: Rule[] = [
  {
    code: "missing_title", severity: "error", field: "title",
    message: "Product name is missing.",
    fix: "Add a clear product name, e.g. 'Organic Whole Wheat Atta 5 kg'.",
    test: (i) => !i.title,
  },
  {
    code: "missing_price", severity: "error", field: "price",
    message: "Selling price is missing.",
    fix: "Add the selling price in rupees.",
    test: (i) => !i.price && !i.mrp,
  },
  {
    code: "price_above_mrp", severity: "error", field: "price",
    message: "Selling price is higher than MRP.",
    fix: "Selling price must not exceed MRP. Correct the price or the MRP.",
    test: (i) => !!i.price && !!i.mrp && i.price.amount > i.mrp.amount,
  },
  {
    code: "zero_price", severity: "warning", field: "price",
    message: "Price is zero.",
    fix: "Check whether this item is really free.",
    test: (i) => !!i.price && i.price.amount === 0,
  },
  {
    code: "invalid_gtin", severity: "error", field: "gtin",
    message: "Barcode (GTIN) has a wrong length or check digit.",
    fix: "Copy the barcode number exactly from the pack or your GS1 account. Format the Excel column as Text.",
    test: (i) => !!i.gtin && !isValidGtin(i.gtin),
  },
  {
    code: "invalid_hsn", severity: "error", field: "hsnCode",
    message: "HSN code should have 4, 6 or 8 digits.",
    fix: "Use the HSN code from your GST invoices.",
    test: (i) => !!i.hsnCode && !isValidHsn(i.hsnCode),
  },
  {
    code: "unusual_gst_rate", severity: "warning", field: "gstRate",
    message: "GST rate is not one of the commonly used slabs.",
    fix: "Check the GST rate for this HSN code with your accountant.",
    test: (i) => i.gstRate !== undefined && !COMMON_GST_RATES.includes(i.gstRate),
  },
  {
    code: "invalid_fssai", severity: "error", field: "fssaiLicense",
    message: "FSSAI number should have 14 digits.",
    fix: "Copy the 14-digit FSSAI licence or registration number printed on the pack.",
    test: (i) => !!i.fssaiLicense && !isValidFssai(i.fssaiLicense),
  },
  {
    code: "food_missing_fssai", severity: "warning", field: "fssaiLicense",
    message: "Food item without an FSSAI number.",
    fix: "Add the FSSAI licence number. Shoppers and agents look for it on food products.",
    test: (i) => !!i.isFood && !i.fssaiLicense,
  },
  {
    code: "food_missing_veg", severity: "warning", field: "vegStatus",
    message: "Food item without a veg/non-veg mark.",
    fix: "Add 'Veg' or 'Non-Veg'. Many Indian shoppers filter on this.",
    test: (i) => !!i.isFood && !i.vegStatus,
  },
  {
    code: "missing_description", severity: "warning", field: "description",
    message: "Description is missing or very short.",
    fix: "Write 2–4 sentences: what it is, key features, who it is for. Agents use this to match shopper questions.",
    test: (i) => !i.description || i.description.length < 40,
  },
  {
    code: "missing_image", severity: "warning", field: "image",
    message: "No product image URL.",
    fix: "Add at least one public image link (https://...).",
    test: (i) => i.images.length === 0,
  },
  {
    code: "missing_gtin", severity: "warning", field: "gtin",
    message: "No barcode (GTIN).",
    fix: "Add the GS1 barcode number if the product has one. Agents use it to match identical products.",
    test: (i) => !i.gtin,
  },
  {
    code: "missing_mrp", severity: "warning", field: "mrp",
    message: "MRP is missing.",
    fix: "Add the MRP printed on the pack.",
    test: (i) => !i.mrp,
  },
  {
    code: "missing_brand", severity: "info", field: "brand",
    message: "Brand is missing.",
    fix: "Add the brand name (use your store name for own-brand items).",
    test: (i) => !i.brand,
  },
  {
    code: "missing_category", severity: "warning", field: "category",
    message: "Category is missing.",
    fix: "Add a category like 'Grocery > Atta & Flours'.",
    test: (i) => !i.category,
  },
  {
    code: "missing_hsn", severity: "info", field: "hsnCode",
    message: "HSN code is missing.",
    fix: "Add the HSN code used on your GST invoices.",
    test: (i) => !i.hsnCode,
  },
  {
    code: "missing_origin", severity: "warning", field: "countryOfOrigin",
    message: "Country of origin is missing.",
    fix: "Add the country of origin (e.g. India). It is required for products sold online in India.",
    test: (i) => !i.countryOfOrigin,
  },
  {
    code: "missing_net_quantity", severity: "warning", field: "netQuantity",
    message: "Net quantity is missing.",
    fix: "Add net quantity with a unit, e.g. 500 g, 1 l, 2 pcs.",
    test: (i) => !i.netQuantity,
  },
  {
    code: "missing_manufacturer", severity: "info", field: "manufacturer",
    message: "Manufacturer, packer or importer details are missing.",
    fix: "Add the name and address of the manufacturer, packer or importer as printed on the pack.",
    test: (i) => !i.manufacturer && !i.packer && !i.importer,
  },
  {
    code: "missing_availability", severity: "warning", field: "availability",
    message: "Stock status is unknown.",
    fix: "Add a stock quantity or 'In stock' / 'Out of stock'.",
    test: (i) => !i.availability,
  },
  {
    code: "missing_delivery", severity: "info", field: "serviceablePincodes",
    message: "No delivery area given.",
    fix: "Add serviceable pincodes (or 'All India') so agents can answer 'does it deliver to me?'.",
    test: (i) => !i.allIndia && !i.serviceablePincodes?.length,
  },
  {
    code: "missing_returns", severity: "info", field: "returnWindowDays",
    message: "No return policy given.",
    fix: "Add return days (e.g. 7) or a return policy link.",
    test: (i) => i.returnWindowDays === undefined && !i.returnPolicyUrl && !i.returnType,
  },
  {
    code: "missing_url", severity: "info", field: "url",
    message: "No product page link.",
    fix: "Add a product page URL if you have a website or marketplace listing.",
    test: (i) => !i.url,
  },
  {
    code: "long_title", severity: "info", field: "title",
    message: "Product name is longer than 150 characters.",
    fix: "Keep names short and put details in the description.",
    test: (i) => i.title.length > 150,
  },
];

/** Runs all rules over a catalog and merges parse issues. Issues are grouped by code. */
export function validateCatalog(catalog: Catalog, store?: StoreInfo): Issue[] {
  const grouped = new Map<string, Issue>();
  for (const item of catalog.items) {
    for (const r of RULES) {
      if (!r.test(item)) continue;
      const g = grouped.get(r.code);
      if (g) g.rows.push(item.row);
      else grouped.set(r.code, { severity: r.severity, code: r.code, field: r.field, message: r.message, fix: r.fix, rows: [item.row] });
    }
  }
  const issues = [...catalog.parseIssues, ...grouped.values()];
  if (catalog.items.length === 0 && !issues.some((i) => i.code === "no_header")) {
    issues.push({ severity: "error", code: "empty_catalog", rows: [], message: "The catalog has no product rows.", fix: "Add at least one product row under the header." });
  }
  if (store) {
    if (!store.name) issues.push({ severity: "warning", code: "missing_store_name", rows: [], message: "Store name is missing.", fix: "Pass --store-name." });
    if (store.gstin && !isValidGstin(store.gstin)) issues.push({ severity: "warning", code: "invalid_gstin", rows: [], field: "gstin", message: "GSTIN format looks wrong.", fix: "Use the 15-character GSTIN from your GST certificate." });
  }
  const order = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity] || b.rows.length - a.rows.length);
}
