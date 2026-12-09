import type { CatalogItem } from "./types.js";

export interface ProductGroup {
  id: string;
  title: string;
  items: CatalogItem[];
}

/**
 * Groups variant rows into products. Rows sharing a group ID (style code / parent SKU)
 * form one product; every other row is its own product.
 */
export function groupItems(items: CatalogItem[]): ProductGroup[] {
  const groups = new Map<string, ProductGroup>();
  for (const item of items) {
    const key = item.groupId ? `g:${item.groupId}` : `i:${item.id}`;
    let g = groups.get(key);
    if (!g) {
      g = { id: item.groupId ?? item.id, title: item.productTitle ?? (item.groupId ? commonTitle(item) : item.title), items: [] };
      groups.set(key, g);
    }
    g.items.push(item);
  }
  // Make product titles of multi-variant groups the shared prefix of variant titles when no explicit title exists.
  for (const g of groups.values()) {
    if (g.items.length > 1 && !g.items[0].productTitle) g.title = sharedPrefix(g.items.map((i) => i.title)) || g.items[0].title;
  }
  return Array.from(groups.values());
}

function commonTitle(item: CatalogItem): string {
  return item.title;
}

function sharedPrefix(titles: string[]): string {
  if (!titles.length) return "";
  let p = titles[0];
  for (const t of titles.slice(1)) {
    while (p && !t.startsWith(p)) p = p.slice(0, -1);
  }
  return p.replace(/[\s\-–,(/|]+$/, "").trim();
}

/** Human title for a variant inside a group, e.g. "Red / M". */
export function variantLabel(item: CatalogItem, group: ProductGroup): string {
  const opts = [item.color, item.size].filter(Boolean);
  if (opts.length) return opts.join(" / ");
  if (group.items.length > 1 && item.title.startsWith(group.title)) {
    const rest = item.title.slice(group.title.length).replace(/^[\s\-–,(/|]+|[)\s]+$/g, "");
    if (rest) return rest;
  }
  return item.title;
}
