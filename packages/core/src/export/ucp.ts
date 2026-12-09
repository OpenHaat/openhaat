/**
 * UCP (Universal Commerce Protocol) catalog export and business profile.
 * Target: UCP release 2026-08-25 (`shopping/types/product.json`, `profile.json`).
 * India data goes into `metadata["dev.openhaat.india"]` on each variant.
 */
import { groupItems, variantLabel } from "../group.js";
import { isValidGtin } from "../validate.js";
import type { Catalog, CatalogItem, StoreInfo } from "../types.js";
import { indiaExtension, indiaFactsMarkdown, INDIA_EXTENSION_KEY, unitPricing } from "./india.js";

export const UCP_VERSION = "2026-08-25";

export interface UcpExportOptions {
  store: StoreInfo;
  productUrl?: (item: CatalogItem) => string | undefined;
}

export type UcpProduct = Record<string, unknown> & {
  id: string;
  title: string;
  variants: Record<string, unknown>[];
};

export function toUcpProducts(catalog: Catalog, opts: UcpExportOptions): UcpProduct[] {
  return groupItems(catalog.items.filter((i) => i.title && (i.price || i.mrp))).map((group) => {
    const first = group.items[0];
    const variants = group.items.map((item) => ucpVariant(item, group.items.length > 1 ? variantLabel(item, group) : item.title, opts));
    const prices = variants.map((v) => (v.price as { amount: number; currency: string }));
    const min = prices.reduce((a, b) => (b.amount < a.amount ? b : a));
    const max = prices.reduce((a, b) => (b.amount > a.amount ? b : a));
    const product: UcpProduct = {
      id: group.id,
      title: group.title,
      description: { plain: first.description ?? group.title },
      price_range: { min, max },
      variants,
    };
    const listPrices = variants.map((v) => v.list_price as { amount: number; currency: string } | undefined).filter(Boolean) as { amount: number; currency: string }[];
    if (listPrices.length === variants.length) {
      product.list_price_range = {
        min: listPrices.reduce((a, b) => (b.amount < a.amount ? b : a)),
        max: listPrices.reduce((a, b) => (b.amount > a.amount ? b : a)),
      };
    }
    const url = first.url ?? opts.productUrl?.(first);
    if (url) product.url = url;
    if (first.category) product.categories = [{ value: first.category, taxonomy: "merchant" }];
    const media = uniq(group.items.flatMap((i) => i.images)).map((u) => ({ type: "image", url: u, alt_text: group.title }));
    if (media.length) product.media = media;
    const optionNames: [string, keyof CatalogItem][] = [["Color", "color"], ["Size", "size"]];
    const options = optionNames
      .map(([name, key]) => ({ name, values: uniq(group.items.map((i) => i[key] as string | undefined).filter(Boolean) as string[]).map((label) => ({ label })) }))
      .filter((o) => o.values.length > 0 && group.items.length > 1);
    if (options.length) product.options = options;
    const tags = uniq(group.items.flatMap((i) => i.tags));
    if (tags.length) product.tags = tags;
    if (first.brand) product.metadata = { brand: first.brand };
    return product;
  });
}

function ucpVariant(item: CatalogItem, title: string, opts: UcpExportOptions): Record<string, unknown> {
  const price = (item.price ?? item.mrp)!;
  const facts = indiaFactsMarkdown(item);
  const v: Record<string, unknown> = {
    id: item.id,
    title,
    description: {
      plain: [item.description ?? item.title, facts.replace(/^- /gm, "")].filter(Boolean).join("\n\n"),
      markdown: [item.description ?? item.title, facts].filter(Boolean).join("\n\n"),
    },
    price,
  };
  if (item.sku) v.sku = item.sku;
  if (item.gtin && isValidGtin(item.gtin)) v.barcodes = [{ type: "GTIN", value: item.gtin }];
  const url = item.url ?? opts.productUrl?.(item);
  if (url) v.url = url;
  if (item.category) v.categories = [{ value: item.category, taxonomy: "merchant" }];
  if (item.mrp && item.mrp.amount > price.amount) v.list_price = item.mrp;
  const up = unitPricing(price, item.netQuantity);
  if (up) {
    v.unit_price = {
      amount: up.amount,
      currency: up.currency,
      measure: { unit: up.rec20, value: up.measureSmall, display_text: up.smallUnit },
      reference: { unit: up.rec20, value: up.referenceSmall, display_text: up.smallUnit },
    };
  }
  if (item.availability) v.availability = { available: item.availability !== "out_of_stock" && item.availability !== "discontinued", status: item.availability };
  const options = [item.color ? { name: "Color", label: item.color } : null, item.size ? { name: "Size", label: item.size } : null].filter(Boolean);
  if (options.length) v.options = options;
  if (item.images.length) v.media = item.images.map((u) => ({ type: "image", url: u, alt_text: item.title }));
  if (item.tags.length) v.tags = item.tags;
  v.metadata = { [INDIA_EXTENSION_KEY]: indiaExtension(item, opts.store) };
  const links: { type: string; url: string; title?: string }[] = [];
  const refund = item.returnPolicyUrl ?? opts.store.returnPolicyUrl;
  if (refund) links.push({ type: "refund_policy", url: refund, title: "Return & Refund Policy" });
  if (opts.store.shippingPolicyUrl) links.push({ type: "shipping_policy", url: opts.store.shippingPolicyUrl, title: "Shipping Policy" });
  v.seller = links.length ? { name: opts.store.name, links } : { name: opts.store.name };
  return v;
}

/**
 * Business profile served at `/.well-known/ucp`, declaring the MCP transport and the
 * catalog search/lookup capabilities. `mcpEndpoint` must be a live MCP server (e.g. OpenHaat server).
 */
export function ucpProfile(opts: { mcpEndpoint: string; restEndpoint?: string }) {
  const services: Record<string, unknown>[] = [{
    version: UCP_VERSION,
    spec: `https://ucp.dev/${UCP_VERSION}/specification/overview`,
    transport: "mcp",
    schema: `https://ucp.dev/${UCP_VERSION}/services/shopping/mcp.openrpc.json`,
    endpoint: opts.mcpEndpoint,
  }];
  return {
    ucp: {
      version: UCP_VERSION,
      services: { "dev.ucp.shopping": services },
      capabilities: {
        "dev.ucp.shopping.catalog.search": [{
          version: UCP_VERSION,
          spec: `https://ucp.dev/${UCP_VERSION}/specification/shopping/catalog/search`,
          schema: `https://ucp.dev/${UCP_VERSION}/schemas/shopping/catalog_search.json`,
        }],
        "dev.ucp.shopping.catalog.lookup": [{
          version: UCP_VERSION,
          spec: `https://ucp.dev/${UCP_VERSION}/specification/shopping/catalog/lookup`,
          schema: `https://ucp.dev/${UCP_VERSION}/schemas/shopping/catalog_lookup.json`,
        }],
      },
      payment_handlers: {},
    },
  };
}

const uniq = <T,>(a: T[]) => Array.from(new Set(a));
