/**
 * Column detection: maps the messy headers found in Indian seller sheets
 * (Excel, Tally exports, Meesho/Flipkart/Amazon templates) to OpenHaat fields.
 */

export type Field =
  | "id" | "groupId" | "sku" | "title" | "productTitle" | "description" | "brand" | "category" | "url"
  | "image" | "price" | "mrp" | "availability" | "stockQuantity" | "gtin" | "hsnCode" | "gstRate"
  | "countryOfOrigin" | "netQuantity" | "netQuantityUnit" | "manufacturer" | "manufacturerAddress"
  | "packer" | "packerAddress" | "importer" | "importerAddress" | "marketedBy" | "consumerCareEmail"
  | "consumerCarePhone" | "consumerCareAddress" | "fssaiLicense" | "vegStatus" | "shelfLife" | "isFood"
  | "color" | "size" | "material" | "allIndia" | "serviceablePincodes" | "shipsFromPincode" | "dispatchDays"
  | "codAvailable" | "returnType" | "returnWindowDays" | "returnPolicyUrl" | "tags";

/** Exact header synonyms (after normalisation). Order inside a list does not matter. */
const SYNONYMS: Record<Field, string[]> = {
  id: ["id", "product id", "item id", "variant id", "sku id", "listing id", "fsn", "asin", "unique id", "item code", "product code"],
  groupId: ["group id", "parent id", "parent sku", "style code", "style id", "product group", "item group id", "parent", "variant group", "catalog id", "design code"],
  sku: ["sku", "seller sku", "seller sku id", "sku code", "article number", "model number", "model no", "part number"],
  title: ["title", "name", "product name", "item name", "product title", "listing title", "stock item", "stock item name", "particulars"],
  productTitle: ["parent name", "parent title", "group name", "style name"],
  description: ["description", "product description", "item description", "long description", "details", "about", "product details", "key features", "bullet points"],
  brand: ["brand", "brand name", "make"],
  category: ["category", "product category", "sub category", "subcategory", "product type", "item type", "vertical", "department", "stock group", "stock category"],
  url: ["url", "link", "product url", "product link", "page url", "website link", "product page"],
  image: ["image", "images", "image url", "image link", "main image", "main image url", "primary image", "photo", "photo url", "picture", "front image", "image urls"],
  price: ["price", "selling price", "sale price", "offer price", "your price", "sp", "rate", "final price", "special price", "discounted price", "price inr", "selling price inr"],
  mrp: ["mrp", "maximum retail price", "mrp inr", "list price", "retail price", "marked price", "mrp per unit", "standard price"],
  availability: ["availability", "status", "stock status", "in stock", "available"],
  stockQuantity: ["stock", "quantity", "qty", "inventory", "stock quantity", "available quantity", "closing stock", "units", "stock qty", "inventory count"],
  gtin: ["gtin", "barcode", "ean", "upc", "ean code", "ean upc", "upc ean", "gtin 13", "barcode number", "isbn"],
  hsnCode: ["hsn", "hsn code", "hsn sac", "hsn sac code", "hsn number", "hsn no", "hs code"],
  gstRate: ["gst", "gst rate", "gst percent", "gst percentage", "tax rate", "gst slab", "igst rate", "igst", "tax", "gst %", "gst rate percent"],
  countryOfOrigin: ["country of origin", "origin", "made in", "country", "origin country", "manufactured in"],
  netQuantity: ["net quantity", "net qty", "net weight", "net wt", "weight", "pack size", "quantity per pack", "net content", "net contents", "volume", "size of pack", "unit quantity"],
  netQuantityUnit: ["net quantity unit", "unit", "uom", "unit of measure", "weight unit", "qty unit"],
  manufacturer: ["manufacturer", "manufacturer name", "manufactured by", "manufacturer details", "mfg by", "mfd by"],
  manufacturerAddress: ["manufacturer address", "manufacturer s address", "mfg address"],
  packer: ["packer", "packer name", "packed by", "packer details", "pkd by"],
  packerAddress: ["packer address", "packer s address"],
  importer: ["importer", "importer name", "imported by", "importer details"],
  importerAddress: ["importer address", "importer s address"],
  marketedBy: ["marketed by", "marketer", "marketer name", "marketed and distributed by"],
  consumerCareEmail: ["consumer care email", "customer care email", "support email", "care email"],
  consumerCarePhone: ["consumer care phone", "customer care number", "customer care phone", "support phone", "care number", "helpline"],
  consumerCareAddress: ["consumer care address", "customer care address"],
  fssaiLicense: ["fssai", "fssai license", "fssai licence", "fssai number", "fssai no", "fssai license number", "fssai licence number", "fssai registration"],
  vegStatus: ["veg", "veg non veg", "veg nonveg", "veg or non veg", "food type", "veg status", "dietary preference", "vegetarian"],
  shelfLife: ["shelf life", "best before", "use by", "expiry"],
  isFood: ["is food", "food item", "food product"],
  color: ["color", "colour", "shade"],
  size: ["size", "variant size", "apparel size", "shoe size"],
  material: ["material", "fabric", "fabric type", "material type"],
  allIndia: ["all india", "pan india", "ships all india", "delivers pan india"],
  serviceablePincodes: ["serviceable pincodes", "pincodes", "delivery pincodes", "pincode", "deliverable pincodes", "pin codes", "service pincodes"],
  shipsFromPincode: ["ships from", "ship from pincode", "dispatch pincode", "pickup pincode", "warehouse pincode", "origin pincode"],
  dispatchDays: ["dispatch days", "procurement sla", "handling time", "dispatch time", "sla", "processing time", "shipping days"],
  codAvailable: ["cod", "cod available", "cash on delivery", "cod allowed"],
  returnType: ["return type", "return policy type"],
  returnWindowDays: ["return days", "return window", "return period", "return window days", "returnable days", "return within days"],
  returnPolicyUrl: ["return policy", "return policy url", "returns url", "refund policy"],
  tags: ["tags", "keywords", "search keywords", "search terms", "labels"],
};

const EXACT = new Map<string, Field>();
for (const [field, names] of Object.entries(SYNONYMS) as [Field, string[]][]) {
  for (const n of names) EXACT.set(normaliseHeader(n), field);
}

/** Lowercases, turns any non-alphanumeric run into one space, and strips unit hints like "(₹)" or "in rs". */
export function normaliseHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/₹|\brs\.?\b|\binr\b|\(in rupees\)|\(rupees\)/g, " inr ")
    .replace(/%/g, " percent ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Fallback patterns for headers that are not exact synonyms. Checked in order. */
const PATTERNS: [RegExp, Field][] = [
  [/^(image|img|photo|picture)s?\s*(url|link)?\s*\d+$/, "image"],
  [/^(other|additional|alt|extra|secondary|back|side)\s+(image|img|photo)/, "image"],
  [/\b(image|img|photo)\b.*\b(url|link)\b/, "image"],
  [/\bmrp\b/, "mrp"],
  [/\bhsn\b/, "hsnCode"],
  [/\bfssai\b/, "fssaiLicense"],
  [/\bgtin\b|\bean\b|\bbarcode\b|\bupc\b/, "gtin"],
  [/\bgst\b/, "gstRate"],
  [/country.*origin|origin.*country/, "countryOfOrigin"],
  [/\bnet\s+(qty|quantity|weight|wt|content)/, "netQuantity"],
  [/manufactur.*address/, "manufacturerAddress"],
  [/manufactur/, "manufacturer"],
  [/packer.*address|packed.*address/, "packerAddress"],
  [/packer|packed by/, "packer"],
  [/importer.*address/, "importerAddress"],
  [/import/, "importer"],
  [/customer care|consumer care/, "consumerCarePhone"],
  [/\bcod\b|cash on delivery/, "codAvailable"],
  [/return.*(day|window|period)/, "returnWindowDays"],
  [/pincode|pin code/, "serviceablePincodes"],
  [/selling price|sale price|offer price/, "price"],
  [/\bprice\b/, "price"],
  [/\b(stock|inventory|qty)\b/, "stockQuantity"],
  [/description|details/, "description"],
  [/\bbrand\b/, "brand"],
  [/categor/, "category"],
  [/\b(product|item)\s+name\b|\btitle\b/, "title"],
  [/\bsku\b/, "sku"],
  [/\bcolou?r\b/, "color"],
  [/\bsize\b/, "size"],
];

/** Fields that may legitimately appear in more than one column. */
const MULTI: Set<Field> = new Set(["image", "tags"]);

/**
 * Detects which field each header holds. Returns header -> field (or null when unknown).
 * A single-value field is assigned to the first matching column only.
 */
export function detectColumns(headers: string[]): Record<string, Field | null> {
  const out: Record<string, Field | null> = {};
  const taken = new Set<Field>();
  // Pass 1: exact synonyms win.
  for (const h of headers) {
    const f = EXACT.get(normaliseHeader(h));
    if (f && (MULTI.has(f) || !taken.has(f))) {
      out[h] = f;
      taken.add(f);
    }
  }
  // Pass 2: patterns for the rest.
  for (const h of headers) {
    if (h in out) continue;
    const n = normaliseHeader(h);
    let found: Field | null = null;
    for (const [re, f] of PATTERNS) {
      if (re.test(n) && (MULTI.has(f) || !taken.has(f))) {
        found = f;
        break;
      }
    }
    out[h] = found;
    if (found) taken.add(found);
  }
  return out;
}
