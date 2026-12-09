/** Value parsers for the formats Indian sellers actually type into sheets. */
import type { AvailabilityStatus, Money, Quantity, QuantityUnit } from "./types.js";

const clean = (v: unknown): string =>
  v === null || v === undefined ? "" : String(v).replace(/ /g, " ").trim();

export function isBlank(v: unknown): boolean {
  const s = clean(v).toLowerCase();
  return s === "" || s === "-" || s === "na" || s === "n/a" || s === "nil" || s === "null" || s === "none";
}

/**
 * "₹1,299.00", "Rs. 1299", "1,29,900", "INR 299", 299 -> paise.
 * Returns undefined when no number is found.
 */
export function parseMoney(v: unknown, currency = "INR"): Money | undefined {
  if (isBlank(v)) return undefined;
  if (typeof v === "number" && Number.isFinite(v)) {
    return v < 0 ? undefined : { amount: Math.round(v * 100), currency };
  }
  const s = clean(v).replace(/₹|rs\.?|inr|\/-|rupees?/gi, "").replace(/,/g, "").trim();
  const m = s.match(/^-?\d+(\.\d+)?$/) ? s : s.match(/\d+(\.\d+)?/)?.[0];
  if (!m) return undefined;
  const n = Number(m);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return { amount: Math.round(n * 100), currency };
}

/** "18%", "18", 0.18 (Excel percent cell), "GST 18%" -> 18 */
export function parsePercent(v: unknown): number | undefined {
  if (isBlank(v)) return undefined;
  if (typeof v === "number" && Number.isFinite(v)) {
    return v > 0 && v < 1 ? round(v * 100, 2) : v;
  }
  const m = clean(v).replace(/,/g, ".").match(/\d+(\.\d+)?/);
  if (!m) return undefined;
  const n = Number(m[0]);
  if (!Number.isFinite(n)) return undefined;
  return n > 0 && n < 1 && !clean(v).includes("%") ? round(n * 100, 2) : n;
}

export function parseInteger(v: unknown): number | undefined {
  if (isBlank(v)) return undefined;
  const m = clean(v).replace(/,/g, "").match(/-?\d+/);
  if (!m) return undefined;
  const n = parseInt(m[0], 10);
  return Number.isFinite(n) ? n : undefined;
}

const TRUE = new Set(["y", "yes", "true", "1", "available", "allowed", "haan", "ha", "enabled", "on"]);
const FALSE = new Set(["n", "no", "false", "0", "not available", "not allowed", "nahi", "disabled", "off"]);

export function parseBool(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (isBlank(v)) return undefined;
  const s = clean(v).toLowerCase();
  if (TRUE.has(s)) return true;
  if (FALSE.has(s)) return false;
  return undefined;
}

/** Stock text or number -> availability. */
export function parseAvailability(v: unknown): AvailabilityStatus | undefined {
  if (isBlank(v)) return undefined;
  const s = clean(v).toLowerCase().replace(/[_-]/g, " ");
  if (/out of stock|sold out|unavailable|not available|^oos$|^no$|^0$/.test(s)) return "out_of_stock";
  if (/pre ?order/.test(s)) return "preorder";
  if (/back ?order/.test(s)) return "backorder";
  if (/discontinued/.test(s)) return "discontinued";
  if (/limited|few left|low stock/.test(s)) return "limited_stock";
  if (/in stock|available|^yes$|^y$|^instock$/.test(s)) return "in_stock";
  return undefined;
}

const UNIT_ALIASES: Record<string, QuantityUnit> = {
  mg: "mg", milligram: "mg", milligrams: "mg",
  g: "g", gm: "g", gms: "g", gram: "g", grams: "g", gr: "g", grm: "g",
  kg: "kg", kgs: "kg", kilo: "kg", kilogram: "kg", kilograms: "kg",
  ml: "ml", mls: "ml", millilitre: "ml", milliliter: "ml", millilitres: "ml", milliliters: "ml",
  l: "l", ltr: "l", ltrs: "l", lt: "l", litre: "l", liter: "l", litres: "l", liters: "l",
  mm: "mm", cm: "cm", m: "m", mtr: "m", metre: "m", meter: "m", metres: "m", meters: "m",
  sqm: "sq_m", "sq m": "sq_m", "sq.m": "sq_m",
  pc: "pc", pcs: "pc", piece: "pc", pieces: "pc", n: "pc", nos: "pc", no: "pc", unit: "pc", units: "pc", count: "pc", ct: "pc", tablets: "pc", capsules: "pc",
  pair: "pair", pairs: "pair", set: "set", sets: "set", dozen: "dozen", dz: "dozen",
};

/** "500 g", "1kg", "1.5 Ltr", "250ml", "6 pcs", "Pack of 2" -> quantity. */
export function parseQuantity(v: unknown, unitHint?: unknown): Quantity | undefined {
  if (isBlank(v)) return undefined;
  const s = clean(v).toLowerCase();
  // Multipacks: "3 x 75 g", "2 × 500ml" -> total quantity.
  const multi = s.match(/^(\d+)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*([a-z.]{1,12})\s*$/);
  if (multi) {
    const inner = parseQuantity(`${multi[2]} ${multi[3]}`);
    if (inner) return { value: Number((inner.value * Number(multi[1])).toFixed(3)), unit: inner.unit };
  }
  const pack = s.match(/pack of\s*(\d+)/);
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*([a-z.\s]{0,12})/);
  if (!m) return pack ? { value: Number(pack[1]), unit: "pc" } : undefined;
  const value = Number(m[1].replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return undefined;
  let unitText = m[2].trim().replace(/\.$/, "");
  if (!unitText && unitHint !== undefined) unitText = clean(unitHint).toLowerCase();
  const unit = UNIT_ALIASES[unitText] ?? UNIT_ALIASES[unitText.split(/\s+/)[0]];
  if (!unit) return pack ? { value: Number(pack[1]), unit: "pc" } : undefined;
  return { value, unit };
}

const COUNTRIES: Record<string, string> = {
  india: "IN", bharat: "IN", "made in india": "IN", in: "IN", ind: "IN",
  china: "CN", prc: "CN", cn: "CN", chn: "CN",
  "united states": "US", usa: "US", us: "US", america: "US",
  "united kingdom": "GB", uk: "GB", gb: "GB", england: "GB",
  japan: "JP", jp: "JP", korea: "KR", "south korea": "KR", kr: "KR",
  vietnam: "VN", "viet nam": "VN", vn: "VN", bangladesh: "BD", bd: "BD",
  "sri lanka": "LK", lk: "LK", nepal: "NP", np: "NP", thailand: "TH", th: "TH",
  indonesia: "ID", malaysia: "MY", my: "MY", singapore: "SG", sg: "SG",
  "united arab emirates": "AE", uae: "AE", ae: "AE", germany: "DE", de: "DE",
  france: "FR", fr: "FR", italy: "IT", it: "IT", spain: "ES", es: "ES",
  taiwan: "TW", tw: "TW", "hong kong": "HK", hk: "HK", turkey: "TR", tr: "TR",
  switzerland: "CH", ch: "CH", australia: "AU", au: "AU", canada: "CA", ca: "CA",
};

/** "India", "Made in India", "IN" -> "IN". Unknown two-letter codes are kept as-is. */
export function parseCountry(v: unknown): string | undefined {
  if (isBlank(v)) return undefined;
  const s = clean(v).toLowerCase().replace(/^made in\s+/, "").replace(/[.]/g, "").trim();
  if (COUNTRIES[s]) return COUNTRIES[s];
  if (/^[a-z]{2}$/.test(s)) return s.toUpperCase();
  return undefined;
}

/** "Veg", "Vegetarian", "Non-Veg", "Egg" -> veg / non_veg. */
export function parseVeg(v: unknown): "veg" | "non_veg" | undefined {
  if (isBlank(v)) return undefined;
  const s = clean(v).toLowerCase().replace(/[-_\s]/g, "");
  if (/^(nonveg|nonvegetarian|nv|egg|eggetarian|containsegg|meat|chicken|fish)/.test(s)) return "non_veg";
  if (/^(veg|vegetarian|pureveg|v|vegan|green)/.test(s)) return "veg";
  return undefined;
}

/** Digits only (keeps leading zeros). Handles Excel turning barcodes into 8.90123E+12. */
export function parseDigits(v: unknown): string | undefined {
  if (isBlank(v)) return undefined;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return undefined;
    return BigInt(Math.round(v)).toString();
  }
  const s = clean(v);
  if (/^\d+(\.\d+)?e\+\d+$/i.test(s)) return BigInt(Math.round(Number(s))).toString();
  const d = s.replace(/[\s-]/g, "");
  return /^\d+$/.test(d) ? d : undefined;
}

/** "560001, 560002", "560001-560099", "560001 to 560099" -> ["560001", "560001-560099"]. */
export function parsePincodes(v: unknown): { pincodes: string[]; allIndia: boolean; invalid: string[] } {
  const out = { pincodes: [] as string[], allIndia: false, invalid: [] as string[] };
  if (isBlank(v)) return out;
  const s = clean(v).toLowerCase();
  if (/all india|pan india|all over india|everywhere|^all$/.test(s)) {
    out.allIndia = true;
    return out;
  }
  for (const raw of s.split(/[,;|/\n]+/)) {
    const part = raw.trim().replace(/\s+to\s+/, "-").replace(/\s*-\s*/, "-");
    if (!part) continue;
    if (/^[1-9]\d{5}$/.test(part) || /^[1-9]\d{5}-[1-9]\d{5}$/.test(part)) out.pincodes.push(part);
    else out.invalid.push(raw.trim());
  }
  return out;
}

/** Splits "Name, Address..." or "Name - Address" into a party. */
export function parseParty(name: unknown, address?: unknown): { name: string; address?: string } | undefined {
  if (isBlank(name)) return undefined;
  const n = clean(name);
  const a = isBlank(address) ? undefined : clean(address);
  if (a) return { name: n, address: a };
  const split = n.match(/^([^,\n]{2,80}?)\s*[,\n-]\s*(.{8,})$/);
  if (split) return { name: split[1].trim(), address: split[2].trim() };
  return { name: n };
}

export function parseList(v: unknown): string[] {
  if (isBlank(v)) return [];
  return clean(v)
    .split(/[,;|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function cleanText(v: unknown): string | undefined {
  if (isBlank(v)) return undefined;
  return clean(v).replace(/\s+\n/g, "\n");
}

export function parseUrl(v: unknown): string | undefined {
  if (isBlank(v)) return undefined;
  const s = clean(v);
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function round(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}
