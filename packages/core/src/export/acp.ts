/**
 * ACP (Agentic Commerce Protocol) product feed export.
 * Target: spec version 2026-04-17, schema.feed.json `Product` / `UpsertProductsRequest`.
 * ACP products and variants allow no extra fields, so India data goes into
 * list_price (MRP), barcodes (GTIN), unit_price and the description; the full
 * extension is published separately (see `indiaCompanion`).
 */
import { groupItems, variantLabel } from "../group.js";
import { isValidGtin } from "../validate.js";
import type { Catalog, CatalogItem, StoreInfo } from "../types.js";
import { indiaExtension, indiaFactsMarkdown, INDIA_EXTENSION_KEY, INDIA_EXTENSION_SCHEMA_URL, unitPricing } from "./india.js";

export const ACP_FEED_VERSION = "2026-04-17";

export interface AcpExportOptions {
  store: StoreInfo;
  /** Used to build product URLs when rows have none: `${baseUrl}/p/${slug}.html`. */
  productUrl?: (item: CatalogItem) => string | undefined;
}

export function toAcpProducts(catalog: Catalog, opts: AcpExportOptions): { products: unknown[] } {
  const products = groupItems(catalog.items.filter((i) => i.title && (i.price || i.mrp))).map((group) => {
    const first = group.items[0];
    const productUrl = first.url ?? opts.productUrl?.(first);
    const product: Record<string, unknown> = { id: group.id, title: group.title };
    if (first.description) product.description = { plain: first.description };
    if (productUrl) product.url = productUrl;
    const media = uniq(group.items.flatMap((i) => i.images)).map((url) => ({ type: "image", url, alt_text: group.title }));
    if (media.length) product.media = media;
    product.variants = group.items.map((item) => acpVariant(item, group.items.length > 1 ? variantLabel(item, group) : item.title, opts));
    return product;
  });
  return { products };
}

function acpVariant(item: CatalogItem, title: string, opts: AcpExportOptions): Record<string, unknown> {
  const v: Record<string, unknown> = { id: item.id, title };
  const facts = indiaFactsMarkdown(item);
  const body = item.description ?? "";
  if (body || facts) {
    v.description = {
      plain: [body, facts.replace(/^- /gm, "")].filter(Boolean).join("\n\n"),
      markdown: [body, facts].filter(Boolean).join("\n\n"),
    };
  }
  const url = item.url ?? opts.productUrl?.(item);
  if (url) v.url = url;
  if (item.gtin && isValidGtin(item.gtin)) v.barcodes = [{ type: "GTIN", value: item.gtin }];
  const price = item.price ?? item.mrp;
  if (price) v.price = price;
  if (item.mrp && price && item.mrp.amount > price.amount) v.list_price = item.mrp;
  const up = unitPricing(price, item.netQuantity);
  if (up) {
    v.unit_price = {
      amount: up.amount,
      currency: up.currency,
      measure: { value: up.measureSmall, unit: up.smallUnit },
      reference: { value: up.referenceLabel.value, unit: up.referenceLabel.unit },
    };
  }
  if (item.availability) v.availability = { available: item.availability !== "out_of_stock" && item.availability !== "discontinued", status: item.availability };
  if (item.category) v.categories = [{ value: item.category, taxonomy: "merchant" }];
  v.condition = ["new"];
  const options = [
    item.color ? { name: "Color", value: item.color } : null,
    item.size ? { name: "Size", value: item.size } : null,
  ].filter(Boolean);
  if (options.length) v.variant_options = options;
  if (item.images.length) v.media = item.images.map((url) => ({ type: "image", url, alt_text: item.title }));
  const links = sellerLinks(item, opts.store);
  v.seller = links.length ? { name: opts.store.name, links } : { name: opts.store.name };
  return v;
}

function sellerLinks(item: CatalogItem, store: StoreInfo) {
  const links: { type: string; title: string; url: string }[] = [];
  const refund = item.returnPolicyUrl ?? store.returnPolicyUrl;
  if (refund) links.push({ type: "refund_policy", title: "Return & Refund Policy", url: refund });
  if (store.shippingPolicyUrl) links.push({ type: "shipping_policy", title: "Shipping Policy", url: store.shippingPolicyUrl });
  if (store.privacyPolicyUrl) links.push({ type: "privacy_policy", title: "Privacy Policy", url: store.privacyPolicyUrl });
  if (store.termsUrl) links.push({ type: "terms_of_service", title: "Terms of Service", url: store.termsUrl });
  return links;
}

/** Companion document carrying the full India extension for each ACP variant, keyed by variant id. */
export function indiaCompanion(catalog: Catalog, store: StoreInfo) {
  return {
    extension: INDIA_EXTENSION_KEY,
    schema: INDIA_EXTENSION_SCHEMA_URL,
    store: store.name,
    generated_at: new Date().toISOString(),
    variants: Object.fromEntries(catalog.items.filter((i) => i.title).map((i) => [i.id, indiaExtension(i, store)])),
  };
}

const uniq = <T,>(a: T[]) => Array.from(new Set(a));
