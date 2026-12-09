/**
 * Store URL checker: how readable is a live store for AI shopping agents?
 * Network access is injected (`fetcher`) so callers can add SSRF protection, timeouts and size limits.
 */

export interface FetchResult {
  status: number;
  url: string;
  contentType?: string;
  text: string;
}
export type Fetcher = (url: string) => Promise<FetchResult>;

export type CheckStatus = "pass" | "warn" | "fail" | "info";

export interface StoreCheck {
  key: string;
  label: string;
  status: CheckStatus;
  weight: number;
  detail: string;
  fix?: string;
}

export interface StoreCheckResult {
  url: string;
  checkedAt: string;
  reachable: boolean;
  platform?: string;
  productPage?: string;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  checks: StoreCheck[];
}

const AI_AGENTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "Amazonbot", "Meta-ExternalAgent"];

export function extractJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const data = JSON.parse(m[1].trim().replace(/^<!--|-->$/g, ""));
      const stack = Array.isArray(data) ? data : [data];
      for (const d of stack) {
        if (d && typeof d === "object" && Array.isArray((d as any)["@graph"])) out.push(...(d as any)["@graph"]);
        else out.push(d);
      }
    } catch {
      /* ignore broken JSON-LD */
    }
  }
  return out;
}

const isType = (node: any, t: string) => {
  const ty = node?.["@type"];
  return Array.isArray(ty) ? ty.includes(t) : ty === t;
};

function findProducts(nodes: unknown[]): any[] {
  const found: any[] = [];
  const walk = (n: any) => {
    if (!n || typeof n !== "object") return;
    if (isType(n, "Product") || isType(n, "ProductGroup")) found.push(n);
    for (const v of Object.values(n)) if (typeof v === "object") walk(v);
  };
  nodes.forEach(walk);
  return found;
}

export function detectPlatform(html: string): string | undefined {
  if (/cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i.test(html)) return "Shopify";
  if (/woocommerce|wp-content\/plugins\/woocommerce/i.test(html)) return "WooCommerce";
  if (/static\.wixstatic\.com|wix\.com/i.test(html)) return "Wix";
  if (/mydukaan|dukaan\.app/i.test(html)) return "Dukaan";
  if (/instamojo/i.test(html)) return "Instamojo";
  if (/magento|mage\/cookies/i.test(html)) return "Magento";
  if (/bigcommerce/i.test(html)) return "BigCommerce";
  if (/squarespace/i.test(html)) return "Squarespace";
  if (/__NEXT_DATA__/.test(html)) return "Custom (Next.js)";
  return undefined;
}

/** Parses robots.txt and returns AI agents that are blocked from the whole site. */
export function blockedAgents(robots: string): string[] {
  const groups: { agents: string[]; disallowAll: boolean; allowAll: boolean }[] = [];
  let current: { agents: string[]; disallowAll: boolean; allowAll: boolean } | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const [k, ...rest] = line.split(":");
    const key = k.trim().toLowerCase();
    const val = rest.join(":").trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], disallowAll: false, allowAll: false };
        groups.push(current);
      }
      current.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (!current) continue;
      if (key === "disallow" && val === "/") current.disallowAll = true;
      if (key === "allow" && val === "/") current.allowAll = true;
    }
  }
  const star = groups.find((g) => g.agents.includes("*"));
  return AI_AGENTS.filter((a) => {
    const specific = groups.find((g) => g.agents.includes(a.toLowerCase()));
    if (specific) return specific.disallowAll && !specific.allowAll;
    return !!star && star.disallowAll && !star.allowAll;
  });
}

function sitemapUrls(xml: string): string[] {
  return Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)).map((m) => m[1].replace(/&amp;/g, "&"));
}

async function safe(fetcher: Fetcher, url: string): Promise<FetchResult | undefined> {
  try {
    return await fetcher(url);
  } catch {
    return undefined;
  }
}

async function findProductPage(fetcher: Fetcher, origin: string, pageUrl: string, robots: string | undefined, homeHtml: string): Promise<string | undefined> {
  const candidates = new Set<string>();
  // Links on the homepage that look like product pages.
  for (const m of homeHtml.matchAll(/href=["']([^"'#]+)["']/gi)) {
    let abs: URL;
    try {
      abs = new URL(m[1], pageUrl);
    } catch {
      continue;
    }
    if (abs.origin !== origin) continue;
    if (/\/(products?|p|item|shop)\/[^/?]+/i.test(abs.pathname) && !/\/(collections?|category|categories|tag|cart|account)\b/i.test(abs.pathname)) {
      candidates.add(abs.toString());
    }
    if (candidates.size >= 3) break;
  }
  if (candidates.size) return Array.from(candidates)[0];
  // Sitemaps.
  const maps = new Set<string>([`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/product-sitemap.xml`]);
  for (const m of (robots ?? "").matchAll(/^\s*sitemap:\s*(\S+)/gim)) maps.add(m[1]);
  let tried = 0;
  for (const map of maps) {
    if (tried++ > 4) break;
    const r = await safe(fetcher, map);
    if (!r || r.status !== 200) continue;
    const locs = sitemapUrls(r.text);
    const productLoc = locs.find((u) => /\/(products?|p|item)\/[^/]+/i.test(u) && !u.endsWith(".xml"));
    if (productLoc) return productLoc;
    const child = locs.find((u) => /product/i.test(u) && u.endsWith(".xml"));
    if (child) {
      const c = await safe(fetcher, child);
      const loc = c && c.status === 200 ? sitemapUrls(c.text).find((u) => !u.endsWith(".xml") && u.replace(/\/$/, "") !== origin) : undefined;
      if (loc) return loc;
    }
  }
  return undefined;
}

export async function checkStoreUrl(inputUrl: string, fetcher: Fetcher): Promise<StoreCheckResult> {
  let url = inputUrl.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  const origin = new URL(url).origin;
  const checks: StoreCheck[] = [];
  const home = await safe(fetcher, url);
  const result = (reachable: boolean, platform?: string, productPage?: string): StoreCheckResult => {
    const total = checks.reduce((s, c) => s + c.weight, 0);
    const got = checks.reduce((s, c) => s + (c.status === "pass" ? c.weight : c.status === "warn" ? c.weight / 2 : 0), 0);
    const score = total ? Math.round((got / total) * 100) : 0;
    const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";
    return { url, checkedAt: new Date().toISOString(), reachable, platform, productPage, score, grade, checks };
  };
  if (!home || home.status >= 400) {
    checks.push({ key: "reachable", label: "Store reachable", status: "fail", weight: 100, detail: home ? `The homepage returned HTTP ${home.status}.` : "Could not load the homepage.", fix: "Check the URL. Some stores block automated checks." });
    return result(false);
  }
  const platform = detectPlatform(home.text);
  checks.push({
    key: "https", label: "Secure (HTTPS)", weight: 5,
    status: home.url.startsWith("https://") ? "pass" : "fail",
    detail: home.url.startsWith("https://") ? "The store uses HTTPS." : "The store does not use HTTPS.",
    fix: "Enable HTTPS. Agents avoid insecure checkouts.",
  });

  const robots = await safe(fetcher, `${origin}/robots.txt`);
  const robotsText = robots && robots.status === 200 ? robots.text : undefined;
  const blocked = robotsText ? blockedAgents(robotsText) : [];
  checks.push({
    key: "robots", label: "AI agents allowed (robots.txt)", weight: 15,
    status: blocked.length === 0 ? "pass" : blocked.length >= 4 ? "fail" : "warn",
    detail: blocked.length ? `robots.txt blocks: ${blocked.join(", ")}.` : robotsText ? "robots.txt does not block AI shopping agents." : "No robots.txt found (nothing is blocked).",
    fix: blocked.length ? "Allow the AI agents you want to be found by. Blocking them hides your products from AI shopping." : undefined,
  });

  const productPage = await findProductPage(fetcher, origin, home.url || url, robotsText, home.text);
  let products = findProducts(extractJsonLd(home.text));
  let pageChecked = url;
  if (productPage) {
    const p = await safe(fetcher, productPage);
    if (p && p.status === 200) {
      const found = findProducts(extractJsonLd(p.text));
      if (found.length) {
        products = found;
        pageChecked = productPage;
      }
    }
  }
  const prod = products[0];
  const offers = prod ? (Array.isArray(prod.offers) ? prod.offers[0] : prod.offers ?? (prod.hasVariant?.[0]?.offers)) : undefined;
  const hasPrice = !!offers && (offers.price !== undefined || offers.lowPrice !== undefined || offers.priceSpecification);
  checks.push({
    key: "product_data", label: "Product structured data (schema.org)", weight: 30,
    status: prod && hasPrice ? "pass" : prod ? "warn" : "fail",
    detail: prod && hasPrice
      ? `Found Product markup with price on ${pageChecked}.`
      : prod
        ? `Found Product markup on ${pageChecked}, but without an offer price.`
        : productPage ? `No Product markup found on ${productPage}.` : "Could not find a product page with Product markup.",
    fix: prod && hasPrice ? undefined : "Add schema.org Product JSON-LD with name, image, offers (price, priceCurrency INR, availability). OpenHaat can generate it.",
  });
  const variantGtin = prod?.hasVariant?.some?.((v: any) => v?.gtin || v?.gtin13 || v?.gtin12 || v?.gtin8 || v?.gtin14);
  const gtin = prod && (prod.gtin || prod.gtin13 || prod.gtin12 || prod.gtin8 || prod.gtin14 || variantGtin);
  checks.push({
    key: "gtin", label: "Barcodes (GTIN) in product data", weight: 10,
    status: gtin ? "pass" : prod ? "warn" : "fail",
    detail: gtin ? "Product markup includes a GTIN." : "No GTIN in product markup.",
    fix: gtin ? undefined : "Add GS1 barcode numbers (gtin13) so agents can match your products exactly.",
  });

  const ucp = await safe(fetcher, `${origin}/.well-known/ucp`);
  let ucpOk = false;
  if (ucp && ucp.status === 200) {
    try {
      ucpOk = !!JSON.parse(ucp.text)?.ucp?.version;
    } catch {
      ucpOk = false;
    }
  }
  checks.push({
    key: "ucp", label: "UCP profile (/.well-known/ucp)", weight: 20,
    status: ucpOk ? "pass" : "fail",
    detail: ucpOk ? "A Universal Commerce Protocol profile was found." : "No UCP profile found.",
    fix: ucpOk ? undefined : platform === "Shopify"
      ? "Shopify stores can join UCP through Shopify Catalog / Agentic Storefronts in the Shopify admin."
      : "Publish a UCP profile so AI agents (Google AI Mode, Gemini and others) can search your catalog. OpenHaat can host one for you.",
  });

  const acp = await safe(fetcher, `${origin}/.well-known/acp.json`);
  checks.push({
    key: "acp", label: "ACP discovery (/.well-known/acp.json)", weight: 0,
    status: acp && acp.status === 200 ? "pass" : "info",
    detail: acp && acp.status === 200 ? "An Agentic Commerce Protocol discovery document was found." : "No ACP discovery document (checkout in ChatGPT is limited to approved merchants, so this is informational).",
  });

  const llms = await safe(fetcher, `${origin}/llms.txt`);
  const llmsOk = !!llms && llms.status === 200 && !/<html/i.test(llms.text.slice(0, 500));
  checks.push({
    key: "llms", label: "llms.txt", weight: 10,
    status: llmsOk ? "pass" : "warn",
    detail: llmsOk ? "llms.txt found." : "No llms.txt found.",
    fix: llmsOk ? undefined : "Add /llms.txt with a short store summary and links to your catalog feeds.",
  });

  const sm = await safe(fetcher, `${origin}/sitemap.xml`);
  const smOk = (!!sm && sm.status === 200 && /<(urlset|sitemapindex)/i.test(sm.text)) || /^\s*sitemap:/im.test(robotsText ?? "");
  checks.push({
    key: "sitemap", label: "Sitemap", weight: 10,
    status: smOk ? "pass" : "warn",
    detail: smOk ? "A sitemap was found." : "No sitemap found.",
    fix: smOk ? undefined : "Publish /sitemap.xml listing your product pages.",
  });

  return result(true, platform, productPage);
}
