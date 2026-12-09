/**
 * Builds a ready-to-host static folder that makes a catalog readable by AI agents and crawlers:
 * product pages with JSON-LD, ACP and UCP feeds, the India companion file, llms.txt,
 * robots.txt and sitemap.xml. Optionally a UCP profile when a live MCP endpoint exists.
 */
import { groupItems } from "../group.js";
import { slugify } from "../read.js";
import type { Catalog, CatalogItem, StoreInfo } from "../types.js";
import { indiaCompanion, toAcpProducts } from "./acp.js";
import { formatMoney, formatQuantity, countryName } from "./india.js";
import { productJsonLd } from "./jsonld.js";
import { toUcpProducts, ucpProfile } from "./ucp.js";

export interface SiteOptions {
  store: StoreInfo;
  /** Public URL where the folder will be hosted, e.g. https://mystore.github.io. Needed for sitemap and absolute links. */
  baseUrl?: string;
  /** Live MCP endpoint serving this catalog (e.g. OpenHaat server). Enables /.well-known/ucp. */
  mcpEndpoint?: string;
}

export type SiteFiles = Map<string, string>;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const jsonForHtml = (o: unknown) => JSON.stringify(o, null, 2).replace(/</g, "\\u003c");

export function pageSlug(item: CatalogItem): string {
  return slugify(item.id) || `item-${item.row}`;
}

export function buildSite(catalog: Catalog, opts: SiteOptions): SiteFiles {
  const base = opts.baseUrl?.replace(/\/+$/, "");
  const store = { ...opts.store, baseUrl: base ?? opts.store.baseUrl };
  const pagePath = (i: CatalogItem) => `p/${pageSlug(i)}.html`;
  const productUrl = (i: CatalogItem) => (base ? `${base}/${pagePath(i)}` : undefined);
  const items = catalog.items.filter((i) => i.title && (i.price || i.mrp));
  const files: SiteFiles = new Map();

  const acp = toAcpProducts(catalog, { store, productUrl });
  const ucp = toUcpProducts(catalog, { store, productUrl });
  files.set("feeds/acp-products.json", JSON.stringify(acp, null, 2));
  files.set("feeds/ucp-products.json", JSON.stringify({ ucp_version: "2026-08-25", products: ucp }, null, 2));
  files.set("feeds/openhaat-india.json", JSON.stringify(indiaCompanion(catalog, store), null, 2));

  for (const item of items) {
    files.set(pagePath(item), productPage(item, store, productUrl(item)));
  }
  files.set("index.html", indexPage(items, store, pagePath));
  files.set("llms.txt", llmsTxt(items, store, base, pagePath, !!opts.mcpEndpoint));
  files.set("robots.txt", robotsTxt(base));
  if (base) files.set("sitemap.xml", sitemap(items, base, pagePath));
  if (opts.mcpEndpoint) files.set(".well-known/ucp", JSON.stringify(ucpProfile({ mcpEndpoint: opts.mcpEndpoint }), null, 2));
  files.set(".nojekyll", "");
  files.set("README.txt", readme(store, !!base, !!opts.mcpEndpoint, groupItems(items).length));
  return files;
}

const CSS = `body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;color:#1f2328;background:#fafafa}
main{max-width:960px;margin:0 auto;padding:24px}header{padding:16px 24px;background:#fff;border-bottom:1px solid #e5e5e5}
h1{font-size:1.5rem;margin:0}a{color:#0b5cad}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px}
.card{background:#fff;border:1px solid #e5e5e5;border-radius:10px;padding:12px}.card img{width:100%;aspect-ratio:1;object-fit:contain;background:#f3f3f3;border-radius:6px}
.price{font-weight:600}.mrp{color:#777;text-decoration:line-through;margin-left:6px;font-weight:400}.facts{padding-left:18px}
.veg{display:inline-block;width:10px;height:10px;border:2px solid #1a7f37;border-radius:2px;position:relative;margin-right:6px}
.veg::after{content:"";position:absolute;inset:2px;border-radius:50%;background:#1a7f37}.nonveg{border-color:#8b4513}.nonveg::after{background:#8b4513}
footer{color:#777;font-size:.85rem;padding:24px;text-align:center}`;

function layout(title: string, store: StoreInfo, body: string, head = ""): string {
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
${head}
</head>
<body>
<header><a href="${title === store.name ? "./" : "../"}"><strong>${esc(store.name)}</strong></a></header>
<main>
${body}
</main>
<footer>Agent-ready catalog generated with <a href="https://github.com/openhaat/openhaat">OpenHaat</a> · Prices in INR, inclusive of all taxes.</footer>
</body>
</html>
`;
}

function productPage(item: CatalogItem, store: StoreInfo, url?: string): string {
  const ld = productJsonLd(item, store, url);
  const price = item.price ?? item.mrp!;
  const facts: string[] = [];
  if (item.brand) facts.push(`Brand: ${esc(item.brand)}`);
  if (item.netQuantity) facts.push(`Net quantity: ${esc(formatQuantity(item.netQuantity))}`);
  if (item.countryOfOrigin) facts.push(`Country of origin: ${esc(countryName(item.countryOfOrigin))}`);
  if (item.fssaiLicense) facts.push(`FSSAI Lic. No.: ${esc(item.fssaiLicense)}`);
  const maker = item.manufacturer ?? item.packer ?? item.importer;
  if (maker) facts.push(`${item.manufacturer ? "Manufactured" : item.packer ? "Packed" : "Imported"} by: ${esc([maker.name, maker.address].filter(Boolean).join(", "))}`);
  if (item.gtin) facts.push(`Barcode (GTIN): ${esc(item.gtin)}`);
  if (item.hsnCode) facts.push(`HSN: ${esc(item.hsnCode)}`);
  if (item.availability) facts.push(`Availability: ${esc(item.availability.replace(/_/g, " "))}`);
  if (item.allIndia) facts.push("Delivers across India");
  else if (item.serviceablePincodes?.length) facts.push(`Delivers to pincodes: ${esc(item.serviceablePincodes.slice(0, 20).join(", "))}${item.serviceablePincodes.length > 20 ? " …" : ""}`);
  if (item.codAvailable !== undefined) facts.push(`Cash on delivery: ${item.codAvailable ? "available" : "not available"}`);
  if (item.returnWindowDays !== undefined) facts.push(item.returnWindowDays === 0 ? "Not returnable" : `${item.returnWindowDays}-day ${item.returnType === "replacement" ? "replacement" : "returns"}`);
  const veg = item.vegStatus ? `<span class="veg ${item.vegStatus === "non_veg" ? "nonveg" : ""}" title="${item.vegStatus === "veg" ? "Vegetarian" : "Non-vegetarian"}"></span>` : "";
  const body = `<article>
<h1>${veg}${esc(item.title)}</h1>
${item.images[0] ? `<p><img src="${esc(item.images[0])}" alt="${esc(item.title)}" style="max-width:360px;width:100%"></p>` : ""}
<p class="price">${esc(formatMoney(price))}${item.mrp && item.mrp.amount > price.amount ? `<span class="mrp">MRP ${esc(formatMoney(item.mrp))}</span>` : ""}</p>
${item.description ? `<p>${esc(item.description).replace(/\n/g, "<br>")}</p>` : ""}
<ul class="facts">${facts.map((f) => `<li>${f}</li>`).join("")}</ul>
${item.url ? `<p><a href="${esc(item.url)}">Buy on the store page</a></p>` : ""}
</article>`;
  const head = `<meta name="description" content="${esc((item.description ?? item.title).slice(0, 160))}">
${url ? `<link rel="canonical" href="${esc(url)}">` : ""}
<script type="application/ld+json">
${jsonForHtml(ld)}
</script>`;
  return layout(`${item.title} | ${store.name}`, store, body, head);
}

function indexPage(items: CatalogItem[], store: StoreInfo, pagePath: (i: CatalogItem) => string): string {
  const cards = items
    .map((i) => {
      const price = i.price ?? i.mrp!;
      return `<div class="card">${i.images[0] ? `<img src="${esc(i.images[0])}" alt="${esc(i.title)}" loading="lazy">` : ""}
<p><a href="${pagePath(i)}">${esc(i.title)}</a></p>
<p class="price">${esc(formatMoney(price))}${i.mrp && i.mrp.amount > price.amount ? `<span class="mrp">${esc(formatMoney(i.mrp))}</span>` : ""}</p></div>`;
    })
    .join("\n");
  const ld = {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    name: store.name,
    ...(store.baseUrl ? { url: store.baseUrl } : {}),
    ...(store.contactEmail ? { email: store.contactEmail } : {}),
    ...(store.contactPhone ? { telephone: store.contactPhone } : {}),
    areaServed: "IN",
  };
  const body = `<h1>${esc(store.name)}</h1>
<p>${items.length} products. Machine-readable feeds: <a href="feeds/ucp-products.json">UCP</a> · <a href="feeds/acp-products.json">ACP</a> · <a href="feeds/openhaat-india.json">India details</a> · <a href="llms.txt">llms.txt</a></p>
<div class="grid">
${cards}
</div>`;
  return layout(store.name, store, body, `<link rel="alternate" type="text/plain" href="llms.txt" title="llms.txt">
<script type="application/ld+json">
${jsonForHtml(ld)}
</script>`);
}

function llmsTxt(items: CatalogItem[], store: StoreInfo, base: string | undefined, pagePath: (i: CatalogItem) => string, hasUcp: boolean): string {
  const link = (p: string) => (base ? `${base}/${p}` : p);
  const lines = [
    `# ${store.name}`,
    "",
    `> Online store in India. ${items.length} products. Prices in INR, inclusive of all taxes. Catalog generated with OpenHaat.`,
    "",
    "## Machine-readable catalog",
    "",
    `- [UCP products (JSON)](${link("feeds/ucp-products.json")}): products and variants in Universal Commerce Protocol format, with India details in metadata["dev.openhaat.india"]`,
    `- [ACP products (JSON)](${link("feeds/acp-products.json")}): Agentic Commerce Protocol product feed`,
    `- [India details (JSON)](${link("feeds/openhaat-india.json")}): MRP, HSN, FSSAI, net quantity, origin, delivery pincodes and returns per variant`,
    ...(hasUcp ? [`- [UCP profile](${link(".well-known/ucp")}): live catalog search and lookup over MCP`] : []),
    "",
    "## Products",
    "",
    ...items.slice(0, 500).map((i) => {
      const price = i.price ?? i.mrp!;
      return `- [${i.title}](${link(pagePath(i))}): ${formatMoney(price)}${i.netQuantity ? `, ${formatQuantity(i.netQuantity)}` : ""}${i.availability === "out_of_stock" ? ", out of stock" : ""}`;
    }),
  ];
  const contact = [store.contactEmail, store.contactPhone].filter(Boolean).join(", ");
  if (contact) lines.push("", "## Contact", "", `- ${contact}`);
  return lines.join("\n") + "\n";
}

function robotsTxt(base?: string): string {
  return ["# AI shopping agents and search crawlers are welcome.", "User-agent: *", "Allow: /", ...(base ? ["", `Sitemap: ${base}/sitemap.xml`] : [])].join("\n") + "\n";
}

function sitemap(items: CatalogItem[], base: string, pagePath: (i: CatalogItem) => string): string {
  const urls = [`${base}/`, ...items.map((i) => `${base}/${pagePath(i)}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join("\n")}
</urlset>
`;
}

function readme(store: StoreInfo, hasBase: boolean, hasUcp: boolean, productCount: number): string {
  return `Agent-ready catalog for ${store.name} (${productCount} products), generated by OpenHaat.

Host this folder anywhere that serves static files (GitHub Pages, Cloudflare Pages, Netlify, your own server).
${hasBase ? "" : "\nTip: re-run with --base-url https://your-site so links, sitemap.xml and canonical URLs are absolute.\n"}
What is inside:
  index.html, p/*.html       Product pages with schema.org JSON-LD (read by search engines and AI crawlers)
  feeds/ucp-products.json    UCP products (Universal Commerce Protocol, release 2026-08-25)
  feeds/acp-products.json    ACP product feed (Agentic Commerce Protocol, 2026-04-17)
  feeds/openhaat-india.json  India details per variant (OpenHaat India extension v0.1)
  llms.txt                   Summary for AI assistants
  robots.txt, sitemap.xml    Crawl hints
${hasUcp ? "  .well-known/ucp            UCP business profile pointing to your live MCP endpoint\n" : "\nTo be discoverable as a UCP merchant you also need a live MCP endpoint. Run `openhaat convert ... --mcp-endpoint <url>`\nwith an OpenHaat server URL. See https://github.com/openhaat/openhaat#ucp-endpoint\n"}`;
}
