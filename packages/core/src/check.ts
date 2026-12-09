import { isValidGtin } from "./validate.js";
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

/**
 * Real-world JSON-LD is often slightly broken (raw newlines or tabs inside strings, trailing commas,
 * HTML comments) and minified HTML drops attribute quotes. Browsers and search engines tolerate this,
 * so the checker does too.
 */
export function lenientJsonParse(text: string): unknown {
  const t = text.trim().replace(/^<!--/, "").replace(/-->$/, "").replace(/^\s*\/\/\s*<!\[CDATA\[|\/\/\s*\]\]>\s*$/g, "").trim();
  try {
    return JSON.parse(t);
  } catch {
    /* fall through to repair */
  }
  let out = "";
  let inStr = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (c === "\\") {
        const n = t[i + 1];
        // keep valid escapes; turn invalid ones (e.g. \') into the plain character
        if (n !== undefined && `"\\/bfnrtu`.includes(n)) { out += c + n; i++; }
        else if (n !== undefined) { out += n === '"' ? '\\"' : n; i++; }
        continue;
      }
      if (c === '"') { inStr = false; out += c; continue; }
      const code = c.charCodeAt(0);
      if (code < 0x20) { out += c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" : " "; continue; }
      out += c;
    } else {
      if (c === '"') inStr = true;
      out += c;
    }
  }
  out = out.replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(out);
}

export function extractJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const data = lenientJsonParse(m[1]);
      const stack = Array.isArray(data) ? data : [data];
      for (const d of stack) {
        if (d && typeof d === "object" && Array.isArray((d as any)["@graph"])) out.push(...(d as any)["@graph"]);
        else out.push(d);
      }
    } catch {
      /* ignore JSON-LD that cannot be repaired */
    }
  }
  return out;
}

const normType = (v: unknown) =>
  typeof v === "string" ? v.replace(/^https?:\/\/schema\.org\//i, "").replace(/^schema:/i, "").trim().toLowerCase() : "";

const isType = (node: any, t: string) => {
  const ty = node?.["@type"];
  const want = t.toLowerCase();
  return Array.isArray(ty) ? ty.some((x) => normType(x) === want) : normType(ty) === want;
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

const ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|json|xml|txt|pdf|woff2?|ttf|mp4|webm)$/i;
const sameSite = (a: URL, origin: string) => a.hostname.replace(/^www\./, "") === new URL(origin).hostname.replace(/^www\./, "");

/** True for URLs that look like a single product page (not assets, collections or carts). */
export function looksLikeProductUrl(u: URL): boolean {
  const path = u.pathname;
  if (ASSET.test(path) || /\/cdn\/|\/static\/|\/assets?\/|\/wp-content\//i.test(path)) return false;
  if (/\/(collections?|category|categories|tag|tags|cart|checkout|account|search|blogs?|pages)(\/|$)/i.test(path) && !/\/products?\//i.test(path)) return false;
  return /\/(products?|p|item|dp|buy)\/[^/]+/i.test(path) || /\/[a-z0-9-]+-p-?\d+|\/[a-z0-9-]{8,}\/\d{5,}(\.html)?$|\.html$/i.test(path);
}

const decode = (s: string) => s.replace(/&amp;/g, "&");

/**
 * Yields candidate product pages in priority order, lazily, so the caller can stop at the first page
 * that carries Product markup: homepage /products/ links → Shopify products.json → product sitemaps →
 * other product-looking homepage links.
 */
async function* productCandidates(fetcher: Fetcher, origin: string, pageUrl: string, robots: string | undefined, homeHtml: string, platform?: string): AsyncGenerator<string> {
  const seen = new Set<string>();
  const fresh = (u: string) => (seen.has(u) ? false : (seen.add(u), true));
  const homeLinks: URL[] = [];
  for (const m of homeHtml.matchAll(/href=["']([^"'#]+)["']/gi)) {
    try {
      const abs = new URL(decode(m[1]), pageUrl);
      if (sameSite(abs, origin) && /^https?:$/.test(abs.protocol)) homeLinks.push(abs);
    } catch {
      /* ignore */
    }
  }
  // 1. Homepage links under /product(s)/.
  let n = 0;
  for (const abs of homeLinks) {
    if (n >= 3) break;
    if (/\/products?\/[^/]+/i.test(abs.pathname) && looksLikeProductUrl(abs) && fresh(abs.toString())) {
      n++;
      yield abs.toString();
    }
  }
  // 2. Shopify's public product list.
  if (platform === "Shopify") {
    const r = await safe(fetcher, `${origin}/products.json?limit=3`);
    if (r && r.status === 200) {
      let handles: string[] = [];
      try {
        handles = (JSON.parse(r.text).products ?? []).map((p: any) => p?.handle).filter(Boolean);
      } catch {
        /* not JSON */
      }
      for (const h of handles.slice(0, 2)) {
        const u = `${origin}/products/${h}`;
        if (fresh(u)) yield u;
      }
    }
  }
  // 3. Sitemaps: prefer a product-specific child sitemap, else product-looking URLs.
  const maps = new Set<string>([`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/product-sitemap.xml`]);
  for (const m of (robots ?? "").matchAll(/^\s*sitemap:\s*(\S+)/gim)) maps.add(m[1]);
  const isXml = (u: string) => /\.xml(\.gz)?(\?|$)/i.test(u);
  let tried = 0;
  let fromSitemap = 0;
  for (const map of maps) {
    if (tried++ > 3 || fromSitemap >= 2) break;
    const r = await safe(fetcher, map);
    if (!r || r.status !== 200) continue;
    const locs = sitemapUrls(r.text);
    const child = locs.find((u) => /product/i.test(u) && isXml(u));
    let urls: string[] = [];
    if (child) {
      const c = await safe(fetcher, child);
      if (c && c.status === 200) {
        urls = sitemapUrls(c.text).filter((u) => {
          if (isXml(u)) return false;
          try {
            const p = new URL(u).pathname;
            return p.length > 1 && !ASSET.test(p);
          } catch {
            return false;
          }
        });
      }
    }
    if (!urls.length) {
      urls = locs.filter((u) => {
        try {
          return !isXml(u) && looksLikeProductUrl(new URL(u));
        } catch {
          return false;
        }
      });
    }
    for (const u of urls) {
      if (fromSitemap >= 2) break;
      if (fresh(u)) {
        fromSitemap++;
        yield u;
      }
    }
  }
  // 4. Any other product-looking homepage links (e.g. ".../item-name/12345.html").
  n = 0;
  for (const abs of homeLinks) {
    if (n >= 2) break;
    if (abs.pathname.length > 1 && looksLikeProductUrl(abs) && fresh(abs.toString())) {
      n++;
      yield abs.toString();
    }
  }
}

export async function checkStoreUrl(inputUrl: string, fetcher: Fetcher): Promise<StoreCheckResult> {
  let url = inputUrl.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  let origin = new URL(url).origin;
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
  // Use the final URL after redirects (e.g. example.in -> www.example.in) for everything else.
  try {
    origin = new URL(home.url || url).origin;
  } catch {
    /* keep */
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

  let products = findProducts(extractJsonLd(home.text));
  let pageChecked = home.url || url;
  let productPage: string | undefined;
  let fetched = 0;
  for await (const candidate of productCandidates(fetcher, origin, home.url || url, robotsText, home.text, platform)) {
    if (fetched >= 6) break;
    productPage ??= candidate;
    fetched++;
    const p = await safe(fetcher, candidate);
    if (!p || p.status !== 200) continue;
    const found = findProducts(extractJsonLd(p.text));
    if (found.length) {
      products = found;
      pageChecked = candidate;
      productPage = candidate;
      break;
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
  const gtinValues = (o: any): string[] =>
    !o ? [] : [o.gtin, o.gtin13, o.gtin12, o.gtin8, o.gtin14].filter((v) => v !== undefined && v !== null && v !== "").map((v) => String(v).replace(/\s/g, ""));
  const offerList = prod ? (Array.isArray(prod.offers) ? prod.offers : prod.offers ? [prod.offers] : []) : [];
  const variants = Array.isArray(prod?.hasVariant) ? prod.hasVariant : [];
  const allGtins = prod ? [...gtinValues(prod), ...offerList.flatMap(gtinValues), ...variants.flatMap((v: any) => [...gtinValues(v), ...(Array.isArray(v?.offers) ? v.offers : v?.offers ? [v.offers] : []).flatMap(gtinValues)])] : [];
  const validGtin = allGtins.some((g) => isValidGtin(g));
  const gtinField = allGtins.length > 0;
  checks.push({
    key: "gtin", label: "Barcodes (GTIN) in product data", weight: 10,
    status: validGtin ? "pass" : prod ? "warn" : "fail",
    detail: validGtin
      ? "Product markup includes a valid GTIN barcode."
      : gtinField
        ? `Product markup has a GTIN field, but "${allGtins[0].slice(0, 20)}" is not a valid barcode number.`
        : "No GTIN in product markup.",
    fix: validGtin ? undefined : "Add real GS1 barcode numbers (gtin13) so agents can match your products exactly.",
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
