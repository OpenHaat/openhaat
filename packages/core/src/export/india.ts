import type { CatalogItem, Money, Quantity, StoreInfo } from "../types.js";

export const INDIA_EXTENSION_KEY = "dev.openhaat.india";
export const INDIA_EXTENSION_VERSION = "0.1";
export const INDIA_EXTENSION_SCHEMA_URL = "https://openhaat.dev/spec/india-extension/v0.1/schema.json";

type Dimension = "mass" | "volume" | "length" | "count";

const BASE: Record<Quantity["unit"], { dim: Dimension; toSmall: number; small: string; rec20: string }> = {
  mg: { dim: "mass", toSmall: 0.001, small: "g", rec20: "GRM" },
  g: { dim: "mass", toSmall: 1, small: "g", rec20: "GRM" },
  kg: { dim: "mass", toSmall: 1000, small: "g", rec20: "GRM" },
  ml: { dim: "volume", toSmall: 1, small: "ml", rec20: "MLT" },
  l: { dim: "volume", toSmall: 1000, small: "ml", rec20: "MLT" },
  mm: { dim: "length", toSmall: 0.1, small: "cm", rec20: "CMT" },
  cm: { dim: "length", toSmall: 1, small: "cm", rec20: "CMT" },
  m: { dim: "length", toSmall: 100, small: "cm", rec20: "CMT" },
  sq_m: { dim: "count", toSmall: 1, small: "sq m", rec20: "MTK" },
  pc: { dim: "count", toSmall: 1, small: "pc", rec20: "C62" },
  pair: { dim: "count", toSmall: 1, small: "pair", rec20: "PR" },
  set: { dim: "count", toSmall: 1, small: "set", rec20: "SET" },
  dozen: { dim: "count", toSmall: 12, small: "pc", rec20: "C62" },
};

/** Reference for unit pricing: per 1 kg, 1 l, 1 m, or 1 item. */
const REFERENCE: Record<Dimension, { smallValue: number; label: Quantity }> = {
  mass: { smallValue: 1000, label: { value: 1, unit: "kg" } },
  volume: { smallValue: 1000, label: { value: 1, unit: "l" } },
  length: { smallValue: 100, label: { value: 1, unit: "m" } },
  count: { smallValue: 1, label: { value: 1, unit: "pc" } },
};

export interface UnitPricing {
  /** Net quantity in the small unit (g, ml, cm, pc), integer. */
  measureSmall: number;
  smallUnit: string;
  rec20: string;
  referenceSmall: number;
  referenceLabel: Quantity;
  /** Price per reference unit in minor units. */
  amount: number;
  currency: string;
}

/** Unit sale price (per kg / per l / per m / per item) from price and net quantity. */
export function unitPricing(price: Money | undefined, qty: Quantity | undefined): UnitPricing | undefined {
  if (!price || !qty) return undefined;
  const b = BASE[qty.unit];
  const small = qty.value * b.toSmall;
  const rounded = Math.round(small);
  if (rounded < 1 || Math.abs(small - rounded) > 0.001) return undefined;
  const ref = REFERENCE[b.dim];
  const referenceSmall = ref.smallValue;
  return {
    measureSmall: rounded,
    smallUnit: b.small,
    rec20: b.rec20,
    referenceSmall,
    referenceLabel: b.dim === "count" ? { value: 1, unit: qty.unit === "dozen" ? "pc" : qty.unit } : ref.label,
    amount: Math.round((price.amount / rounded) * referenceSmall),
    currency: price.currency,
  };
}

export function formatQuantity(q: Quantity): string {
  const unit = q.unit === "sq_m" ? "sq m" : q.unit;
  return `${Number(q.value.toFixed(3))} ${unit}`;
}

export function formatMoney(m: Money): string {
  const rupees = m.amount / 100;
  const symbol = m.currency === "INR" ? "₹" : `${m.currency} `;
  return symbol + rupees.toLocaleString("en-IN", { minimumFractionDigits: m.amount % 100 ? 2 : 0, maximumFractionDigits: 2 });
}

/** Builds the `dev.openhaat.india` extension object for one item (only fields that exist). */
export function indiaExtension(item: CatalogItem, store?: StoreInfo): Record<string, unknown> {
  const ext: Record<string, unknown> = { spec_version: INDIA_EXTENSION_VERSION };
  if (item.mrp) ext.mrp = item.mrp;
  if (item.gtin) ext.gtin = item.gtin;
  if (item.hsnCode) ext.hsn_code = item.hsnCode;
  if (item.gstRate !== undefined) ext.gst_rate = item.gstRate;
  if (item.countryOfOrigin) ext.country_of_origin = item.countryOfOrigin;
  if (item.netQuantity) ext.net_quantity = item.netQuantity;
  const up = unitPricing(item.price ?? item.mrp, item.netQuantity);
  if (up) ext.unit_sale_price = { price: { amount: up.amount, currency: up.currency }, per: up.referenceLabel };
  if (item.manufacturer) ext.manufacturer = item.manufacturer;
  if (item.packer) ext.packer = item.packer;
  if (item.importer) ext.importer = item.importer;
  if (item.marketedBy) ext.marketed_by = item.marketedBy;
  if (item.consumerCare) {
    const cc = Object.fromEntries(Object.entries(item.consumerCare).filter(([, v]) => v));
    if (Object.keys(cc).length) ext.consumer_care = cc;
  }
  const food: Record<string, unknown> = {};
  if (item.fssaiLicense && /^\d{14}$/.test(item.fssaiLicense)) food.fssai_license = item.fssaiLicense;
  if (item.vegStatus) food.veg_status = item.vegStatus;
  if (item.shelfLife) food.shelf_life = item.shelfLife;
  if (Object.keys(food).length) ext.food = food;
  const delivery: Record<string, unknown> = {};
  if (item.allIndia !== undefined) delivery.all_india = item.allIndia;
  if (item.serviceablePincodes?.length) delivery.serviceable_pincodes = item.serviceablePincodes;
  if (item.shipsFromPincode) delivery.ships_from_pincode = item.shipsFromPincode;
  if (item.dispatchDays !== undefined && item.dispatchDays >= 0) delivery.dispatch_days = item.dispatchDays;
  if (item.codAvailable !== undefined) delivery.cod_available = item.codAvailable;
  if (Object.keys(delivery).length) ext.delivery = delivery;
  const returns: Record<string, unknown> = {};
  if (item.returnType) returns.type = item.returnType;
  if (item.returnWindowDays !== undefined && item.returnWindowDays >= 0) returns.window_days = item.returnWindowDays;
  const policy = item.returnPolicyUrl ?? store?.returnPolicyUrl;
  if (policy) returns.policy_url = policy;
  if (Object.keys(returns).length) ext.returns = returns;
  if (store?.name || store?.gstin) {
    const seller: Record<string, unknown> = {};
    if (store.name) seller.name = store.name;
    if (store.gstin && /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(store.gstin)) seller.gstin = store.gstin;
    ext.seller = seller;
  }
  return ext;
}

/** Short, shopper-useful India facts as markdown bullets (used where no extension slot exists, e.g. ACP). */
export function indiaFactsMarkdown(item: CatalogItem): string {
  const facts: string[] = [];
  if (item.mrp) facts.push(`MRP: ${formatMoney(item.mrp)} (incl. of all taxes)`);
  if (item.netQuantity) facts.push(`Net quantity: ${formatQuantity(item.netQuantity)}`);
  const up = unitPricing(item.price ?? item.mrp, item.netQuantity);
  if (up && up.referenceLabel.unit !== "pc") facts.push(`Unit price: ${formatMoney({ amount: up.amount, currency: up.currency })} per ${formatQuantity(up.referenceLabel)}`);
  if (item.vegStatus) facts.push(item.vegStatus === "veg" ? "Vegetarian" : "Non-vegetarian");
  if (item.countryOfOrigin) facts.push(`Country of origin: ${countryName(item.countryOfOrigin)}`);
  if (item.fssaiLicense && /^\d{14}$/.test(item.fssaiLicense)) facts.push(`FSSAI Lic. No.: ${item.fssaiLicense}`);
  const maker = item.manufacturer ?? item.packer ?? item.importer;
  if (maker) {
    const role = item.manufacturer ? "Manufactured by" : item.packer ? "Packed by" : "Imported by";
    facts.push(`${role}: ${maker.name}${maker.address ? `, ${maker.address}` : ""}`);
  }
  if (item.allIndia) facts.push("Delivers across India");
  if (item.codAvailable) facts.push("Cash on delivery available");
  if (item.returnWindowDays) facts.push(`${item.returnWindowDays}-day ${item.returnType === "replacement" ? "replacement" : "returns"}`);
  return facts.map((f) => `- ${f}`).join("\n");
}

const NAMES: Record<string, string> = { IN: "India", CN: "China", US: "United States", GB: "United Kingdom", JP: "Japan", KR: "South Korea", VN: "Vietnam", BD: "Bangladesh", LK: "Sri Lanka", NP: "Nepal", TH: "Thailand", AE: "United Arab Emirates", DE: "Germany", FR: "France", IT: "Italy" };
export const countryName = (code: string) => NAMES[code] ?? code;
