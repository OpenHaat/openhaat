/**
 * In-memory implementation of UCP catalog operations (search_catalog, lookup_catalog, get_product)
 * over exported UCP products. Used by the OpenHaat MCP server to give any static catalog a live
 * UCP endpoint. Responses follow UCP release 2026-08-25.
 */
import { INDIA_EXTENSION_KEY } from "./export/india.js";
import { UCP_VERSION, type UcpProduct } from "./export/ucp.js";

type Price = { amount: number; currency: string };
type Variant = Record<string, unknown> & { id: string; title: string; price: Price; sku?: string };

export interface SearchRequest {
  query?: string;
  context?: { postal_code?: string; address_country?: string; intent?: string; [k: string]: unknown };
  filters?: { categories?: string[]; price?: { min?: number; max?: number }; [k: string]: unknown };
  pagination?: { cursor?: string; limit?: number };
}

const envelope = (capability: string) => ({
  version: UCP_VERSION,
  capabilities: { [capability]: [{ version: UCP_VERSION }] },
});

const tokenize = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((t) => t.length > 1);

function textOf(p: UcpProduct): string {
  const parts: string[] = [p.title, JSON.stringify(p.description ?? ""), JSON.stringify(p.categories ?? ""), JSON.stringify(p.tags ?? ""), JSON.stringify((p.metadata as Record<string, unknown> | undefined)?.brand ?? "")];
  for (const v of p.variants) parts.push(String(v.title), String(v.sku ?? ""));
  return parts.join(" ").toLowerCase();
}

function india(v: Record<string, unknown>): Record<string, any> | undefined {
  return (v.metadata as Record<string, any> | undefined)?.[INDIA_EXTENSION_KEY];
}

/** Whether a variant delivers to a pincode, or null when the catalog does not say. */
export function deliversTo(v: Record<string, unknown>, pincode: string): boolean | null {
  const d = india(v)?.delivery;
  if (!d) return null;
  if (d.all_india) return true;
  const list: string[] | undefined = d.serviceable_pincodes;
  if (!list?.length) return null;
  const n = Number(pincode);
  return list.some((p) => {
    const [a, b] = p.split("-");
    return b ? n >= Number(a) && n <= Number(b) : p === pincode;
  });
}

function variantMatchesFilters(v: Variant, req: SearchRequest): boolean {
  const price = req.filters?.price;
  if (price?.min !== undefined && v.price.amount < price.min) return false;
  if (price?.max !== undefined && v.price.amount > price.max) return false;
  const pin = req.context?.postal_code;
  if (pin && /^[1-9]\d{5}$/.test(pin) && deliversTo(v, pin) === false) return false;
  return true;
}

function productMatchesCategories(p: UcpProduct, cats?: string[]): boolean {
  if (!cats?.length) return true;
  const values = [p.categories, ...p.variants.map((v) => v.categories)]
    .flat()
    .filter(Boolean)
    .map((c) => String((c as { value: string }).value).toLowerCase());
  return cats.some((c) => values.some((v) => v === c.toLowerCase() || v.includes(c.toLowerCase())));
}

function withVariants(p: UcpProduct, variants: Variant[]): UcpProduct {
  const prices = variants.map((v) => v.price);
  return {
    ...p,
    variants,
    price_range: {
      min: prices.reduce((a, b) => (b.amount < a.amount ? b : a)),
      max: prices.reduce((a, b) => (b.amount > a.amount ? b : a)),
    },
  };
}

export function searchCatalog(products: UcpProduct[], req: SearchRequest = {}) {
  const terms = tokenize(req.query ?? "");
  const scored: { p: UcpProduct; score: number }[] = [];
  for (const p of products) {
    if (!productMatchesCategories(p, req.filters?.categories)) continue;
    const variants = (p.variants as Variant[]).filter((v) => variantMatchesFilters(v, req));
    if (!variants.length) continue;
    let score = 1;
    if (terms.length) {
      const hay = textOf(p);
      const title = p.title.toLowerCase();
      score = 0;
      for (const t of terms) {
        if (title.includes(t)) score += 3;
        else if (hay.includes(t)) score += 1;
      }
      if (score === 0) continue;
    }
    scored.push({ p: withVariants(p, variants), score });
  }
  scored.sort((a, b) => b.score - a.score);
  const limit = Math.min(Math.max(req.pagination?.limit ?? 10, 1), 50);
  const offset = decodeCursor(req.pagination?.cursor);
  const page = scored.slice(offset, offset + limit).map((s) => s.p);
  const next = offset + limit < scored.length;
  const messages = [] as Record<string, unknown>[];
  const pin = req.context?.postal_code;
  if (pin && !/^[1-9]\d{5}$/.test(pin)) {
    messages.push({ type: "warning", code: "invalid_postal_code", content: "postal_code is not a valid Indian pincode; delivery filtering was skipped." });
  }
  return {
    ucp: envelope("dev.ucp.shopping.catalog.search"),
    products: page,
    pagination: { has_next_page: next, total_count: scored.length, ...(next ? { cursor: encodeCursor(offset + limit) } : {}) },
    ...(messages.length ? { messages } : {}),
  };
}

function findVariant(products: UcpProduct[], id: string): { product: UcpProduct; variant?: Variant; match: string } | undefined {
  for (const p of products) {
    if (p.id === id) return { product: p, match: "exact" };
    for (const v of p.variants as Variant[]) {
      if (v.id === id) return { product: p, variant: v, match: "exact" };
    }
  }
  for (const p of products) {
    for (const v of p.variants as Variant[]) {
      const gtins = ((v.barcodes as { value: string }[] | undefined) ?? []).map((b) => b.value);
      if (v.sku === id || gtins.includes(id)) return { product: p, variant: v, match: "secondary" };
    }
  }
  return undefined;
}

export function lookupCatalog(products: UcpProduct[], req: { ids: string[]; filters?: SearchRequest["filters"]; context?: SearchRequest["context"] }) {
  const byProduct = new Map<string, { product: UcpProduct; variants: Map<string, Variant & { inputs: { id: string; match: string }[] }> }>();
  const missing: string[] = [];
  for (const id of req.ids ?? []) {
    const hit = findVariant(products, id);
    if (!hit) {
      missing.push(id);
      continue;
    }
    let entry = byProduct.get(hit.product.id);
    if (!entry) {
      entry = { product: hit.product, variants: new Map() };
      byProduct.set(hit.product.id, entry);
    }
    const targets = hit.variant ? [hit.variant] : (hit.product.variants as Variant[]);
    for (const v of targets) {
      if (!variantMatchesFilters(v, { filters: req.filters, context: req.context })) continue;
      const existing = entry.variants.get(v.id);
      if (existing) existing.inputs.push({ id, match: hit.match });
      else entry.variants.set(v.id, { ...v, inputs: [{ id, match: hit.match }] });
    }
  }
  const out = Array.from(byProduct.values())
    .filter((e) => e.variants.size > 0)
    .map((e) => withVariants(e.product, Array.from(e.variants.values())));
  const messages = missing.map((id) => ({ type: "info", code: "not_found", content: `No product or variant found for '${id}'.` }));
  return { ucp: envelope("dev.ucp.shopping.catalog.lookup"), products: out, ...(messages.length ? { messages } : {}) };
}

export function getProduct(products: UcpProduct[], req: { id: string; selected?: { name: string; label: string }[] }) {
  const hit = findVariant(products, req.id);
  if (!hit) {
    return {
      ucp: { ...envelope("dev.ucp.shopping.catalog.lookup"), status: "error" },
      messages: [{ type: "error", code: "not_found", content: `No product or variant found for '${req.id}'.`, severity: "recoverable" }],
    };
  }
  let variants = hit.product.variants as Variant[];
  if (hit.variant) variants = [hit.variant, ...variants.filter((v) => v.id !== hit.variant!.id)];
  if (req.selected?.length) {
    const sel = req.selected;
    const matches = variants.filter((v) => sel.every((s) => ((v.options as { name: string; label: string }[] | undefined) ?? []).some((o) => o.name === s.name && o.label === s.label)));
    if (matches.length) variants = [...matches, ...variants.filter((v) => !matches.includes(v))];
  }
  return { ucp: envelope("dev.ucp.shopping.catalog.lookup"), product: { ...hit.product, variants } };
}

function encodeCursor(n: number): string {
  return btoa(JSON.stringify({ o: n }));
}
function decodeCursor(c?: string): number {
  if (!c) return 0;
  try {
    const o = JSON.parse(atob(c)).o;
    return Number.isInteger(o) && o >= 0 ? o : 0;
  } catch {
    return 0;
  }
}
