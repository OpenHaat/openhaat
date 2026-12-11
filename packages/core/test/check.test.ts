import { describe, expect, it } from "vitest";
import { blockedAgents, buildSite, checkStoreUrl, type Fetcher } from "../src/index.js";
import { examples } from "./helpers.js";

function siteFetcher(origin: string, files: Map<string, string>, extra: Record<string, string> = {}): Fetcher {
  return async (url) => {
    const path = new URL(url).pathname.replace(/^\//, "") || "index.html";
    const text = extra[path] ?? files.get(path);
    return text === undefined ? { status: 404, url, text: "Not found" } : { status: 200, url, text };
  };
}

describe("robots.txt parsing", () => {
  it("detects AI agents blocked from the whole site", () => {
    const robots = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nUser-agent: PerplexityBot\nDisallow: /\n\nUser-agent: *\nDisallow: /cart\n";
    expect(blockedAgents(robots)).toEqual(["GPTBot", "ClaudeBot", "PerplexityBot"]);
    expect(blockedAgents("User-agent: *\nDisallow: /\n").length).toBeGreaterThan(5);
    expect(blockedAgents("User-agent: *\nAllow: /\n")).toEqual([]);
  });
});

describe("store checker", () => {
  it("scores an OpenHaat-generated site highly", async () => {
    const origin = "https://desikitchen.example";
    const files = buildSite(examples("grocery.csv"), { store: { name: "Desi Kitchen" }, baseUrl: origin, mcpEndpoint: "https://openhaat.dev/ucp/mcp" });
    const res = await checkStoreUrl(origin, siteFetcher(origin, files));
    expect(res.reachable).toBe(true);
    expect(res.productPage).toMatch(/\/p\/.+\.html$/);
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
    expect(res.checks.find((c) => c.key === "ucp")?.status).toBe("pass");
    expect(res.score).toBeGreaterThanOrEqual(90);
  });

  it("flags a bare store", async () => {
    const res = await checkStoreUrl("bare.example", async (url) =>
      url.endsWith("/") || url === "https://bare.example"
        ? { status: 200, url, text: "<html><body>Hello <a href='/products/mug'>Mug</a></body></html>" }
        : url.endsWith("robots.txt")
          ? { status: 200, url, text: "User-agent: GPTBot\nDisallow: /\n" }
          : url.endsWith("/products/mug")
            ? { status: 200, url, text: "<html>Mug</html>" }
            : { status: 404, url, text: "" });
    expect(res.score).toBeLessThan(40);
    expect(res.checks.find((c) => c.key === "robots")?.status).toBe("warn");
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("fail");
  });

  it("handles an unreachable store", async () => {
    const res = await checkStoreUrl("https://down.example", async () => {
      throw new Error("ECONNREFUSED");
    });
    expect(res.reachable).toBe(false);
    expect(res.score).toBe(0);
  });
});

describe("store checker: real-world regressions (report run, Dec 2026)", () => {
  const productHtml = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Serum","offers":[{"@type":"Offer","price":"599.00","priceCurrency":"INR","gtin13":"4006381333931"}]}</script>`;

  it("ignores Shopify CDN assets and follows www redirects", async () => {
    const res = await checkStoreUrl("shop.example", async (url) => {
      const u = new URL(url);
      if (u.pathname === "/" || u.pathname === "")
        return { status: 200, url: "https://www.shop.example/", text: `<link href="/cdn/shop/files/favicon.png?v=1&amp;width=32"><a href="/collections/all">All</a><a href="https://www.shop.example/products/vitamin-c-serum">Serum</a> cdn.shopify.com` };
      if (u.pathname === "/products/vitamin-c-serum") return { status: 200, url, text: productHtml };
      return { status: 404, url, text: "" };
    });
    expect(res.platform).toBe("Shopify");
    expect(res.productPage).toBe("https://www.shop.example/products/vitamin-c-serum");
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
    expect(res.checks.find((c) => c.key === "gtin")?.status).toBe("pass");
  });

  it("uses Shopify products.json when the homepage has no product links", async () => {
    const res = await checkStoreUrl("https://brand.example", async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") return { status: 200, url, text: `<link rel="icon" href="/cdn/shop/files/logo.png"> Shopify.theme` };
      if (u.pathname === "/products.json") return { status: 200, url, text: JSON.stringify({ products: [{ handle: "atta-5kg" }] }) };
      if (u.pathname === "/products/atta-5kg") return { status: 200, url, text: productHtml };
      return { status: 404, url, text: "" };
    });
    expect(res.productPage).toBe("https://brand.example/products/atta-5kg");
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
  });

  it("follows child sitemaps that have query strings", async () => {
    const res = await checkStoreUrl("https://map.example", async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") return { status: 200, url, text: "<html>no links</html>" };
      if (u.pathname === "/sitemap.xml") return { status: 200, url, text: `<sitemapindex><sitemap><loc>https://map.example/sitemap_products_1.xml?from=1&amp;to=99</loc></sitemap></sitemapindex>` };
      if (u.pathname === "/sitemap_products_1.xml") return { status: 200, url, text: `<urlset><url><loc>https://map.example/</loc></url><url><loc>https://map.example/products/kurta</loc></url></urlset>` };
      if (u.pathname === "/products/kurta") return { status: 200, url, text: productHtml };
      return { status: 404, url, text: "" };
    });
    expect(res.productPage).toBe("https://map.example/products/kurta");
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
  });
});

describe("store checker: second report run regressions", () => {
  const product = (gtin = "4006381333931") => `<script type="application/ld+json">{"@type":"Product","name":"X","gtin13":"${gtin}","offers":{"@type":"Offer","price":"999","priceCurrency":"INR"}}</script>`;

  it("falls through category .html links to the product sitemap", async () => {
    const res = await checkStoreUrl("https://ethnic.example", async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") return { status: 200, url, text: `<a href="/en-in/men/kurta.html">Kurtas</a><a href="/en-in/women/lehenga.html">Lehengas</a><a href="/en-in/sale.html">Sale</a>` };
      if (u.pathname.endsWith(".html") && !u.pathname.includes("UC1")) return { status: 200, url, text: "<html>category</html>" };
      if (u.pathname === "/sitemap_index.xml") return { status: 200, url, text: `<sitemapindex><sitemap><loc>https://ethnic.example/sitemap_0-product.xml</loc></sitemap></sitemapindex>` };
      if (u.pathname === "/sitemap_0-product.xml") return { status: 200, url, text: `<urlset><url><loc>https://ethnic.example/en-in/kurta/silk-kurta/UC100002.html</loc></url></urlset>` };
      if (u.pathname.includes("UC100002")) return { status: 200, url, text: product() };
      return { status: 404, url, text: "" };
    });
    expect(res.productPage).toBe("https://ethnic.example/en-in/kurta/silk-kurta/UC100002.html");
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
  });

  it("tries Shopify products.json when homepage product links have no markup", async () => {
    const res = await checkStoreUrl("https://health.example", async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") return { status: 200, url, text: `cdn.shopify.com <a href="/products/bundle-a">A</a><a href="/products/bundle-b">B</a>` };
      if (u.pathname === "/products/bundle-a" || u.pathname === "/products/bundle-b") return { status: 200, url, text: "<div id=app></div>" };
      if (u.pathname === "/products.json") return { status: 200, url, text: JSON.stringify({ products: [{ handle: "protein" }] }) };
      if (u.pathname === "/products/protein") return { status: 200, url, text: product() };
      return { status: 404, url, text: "" };
    });
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
    expect(res.productPage).toBe("https://health.example/products/protein");
  });

  it("does not count a SKU in the gtin field as a barcode", async () => {
    const res = await checkStoreUrl("https://sku.example", async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") return { status: 200, url, text: `<a href="/products/a">A</a>` };
      if (u.pathname === "/products/a") return { status: 200, url, text: product("SKU-123") };
      return { status: 404, url, text: "" };
    });
    const g = res.checks.find((c) => c.key === "gtin")!;
    expect(g.status).toBe("warn");
    expect(g.detail).toContain("not a valid barcode");
  });
});

describe("JSON-LD tolerance (third report run: Snitch, Fire-Boltt)", () => {
  it("reads unquoted type attributes from minified HTML", async () => {
    const { extractJsonLd } = await import("../src/check.js");
    const html = `<script type=application/ld+json>{"@type":"Product","name":"Tee"}</script>`;
    expect(extractJsonLd(html)).toHaveLength(1);
  });
  it("repairs raw newlines, bad escapes and trailing commas inside JSON-LD", async () => {
    const { extractJsonLd } = await import("../src/check.js");
    const html = `<script type="application/ld+json">{"@type":"Product","name":"Oversized Tee","description":"Soft cotton.\nMachine wash\tcold. Men\\'s fit","offers":{"@type":"Offer","price":"999","priceCurrency":"INR",},}</script>`;
    const nodes = extractJsonLd(html) as any[];
    expect(nodes[0].name).toBe("Oversized Tee");
    expect(nodes[0].offers.price).toBe("999");
  });
  it("accepts full schema.org IRIs and lowercase types", async () => {
    const html = `<html><head><link rel="canonical" href="https://shop.test/products/a"></head><script type="application/ld+json">{"@type":"http://schema.org/Product","name":"A","offers":{"@type":"Offer","price":"10","priceCurrency":"INR"}}</script></html>`;
    const fetcher: Fetcher = async (url) => ({ ok: true, status: 200, url, text: url.includes("robots") || url.includes("llms") || url.includes("sitemap") || url.includes("well-known") ? "" : html });
    const res = await checkStoreUrl("https://shop.test/products/a", fetcher);
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
  });
});

describe("store checker: discontinued products (Fire-Boltt)", () => {
  it("skips a homepage product link that redirects back to the homepage", async () => {
    const home = `<html><a href="/products/old-watch">Old</a><a href="/products/new-watch">New</a><script src="https://cdn.shopify.com/x.js"></script></html>`;
    const product = `<script type="application/ld+json">{"@type":"Product","name":"New Watch","offers":{"@type":"Offer","price":"1999","priceCurrency":"INR"}}</script>`;
    const fetcher: Fetcher = async (url) => {
      if (url.includes("/products/old-watch")) return { status: 200, url: "https://watch.test/", text: home };
      if (url.includes("/products/new-watch")) return { status: 200, url, text: product };
      if (url === "https://watch.test/" || url === "https://watch.test") return { status: 200, url: "https://watch.test/", text: home };
      return { status: 404, url, text: "" };
    };
    const res = await checkStoreUrl("https://watch.test", fetcher);
    const pd = res.checks.find((c) => c.key === "product_data")!;
    expect(pd.status).toBe("pass");
    expect(pd.detail).toContain("new-watch");
  });
});

describe("store checker: broken JSON-LD is found but flagged (Fire-Boltt)", () => {
  it("salvages a Product whose JSON has a stray closing brace, and warns", async () => {
    const page = `<script type="application/ld+json">{ "@context": "http://schema.org/", "@type": "Product", "name": "Brillia", "offers": [{ "@type": "Offer", "price": "2999", "priceCurrency": "INR" }] }, "brand": "X" }</script>`;
    const fetcher: Fetcher = async (url) => (url.includes("/products/brillia") ? { status: 200, url, text: page } : { status: 404, url, text: "" });
    const res = await checkStoreUrl("https://watch.test/products/brillia", fetcher);
    const pd = res.checks.find((c) => c.key === "product_data")!;
    expect(pd.status).toBe("warn");
    expect(pd.detail).toContain("syntax error");
  });
  it("still passes valid Product JSON-LD", async () => {
    const page = `<script type="application/ld+json">{"@type":"Product","name":"A","offers":{"@type":"Offer","price":"10","priceCurrency":"INR"}}</script>`;
    const fetcher: Fetcher = async (url) => (url.includes("/products/a") ? { status: 200, url, text: page } : { status: 404, url, text: "" });
    const res = await checkStoreUrl("https://watch.test/products/a", fetcher);
    expect(res.checks.find((c) => c.key === "product_data")!.status).toBe("pass");
  });
});

describe("product URL patterns", () => {
  it("recognises Snitch-style /name/12345/buy URLs", async () => {
    const { looksLikeProductUrl } = await import("../src/check.js");
    expect(looksLikeProductUrl(new URL("https://www.snitch.com/men-jeans/baggy-fit-washed-core-lab-jeans-mp-sd1036-01/10419626868898/buy"))).toBe(true);
  });
});

describe("expanded run fixes (474 stores)", () => {
  it("does not treat index, terms, contact, about, reviews or category .html pages as product pages", async () => {
    const { looksLikeProductUrl } = await import("../src/check.js");
    const no = ["https://x.in/index.html", "https://x.in/home.html", "https://x.in/terms.html", "https://x.in/contact-us.html",
      "https://x.in/poorvika-about-us-page/page", "https://x.in/reviews/products/cream-100gm", "https://x.in/content/cms/sunscreen",
      "https://x.in/products/new", "https://x.in/jewellery/rings.html", "https://x.in/bhujia.html"];
    for (const u of no) expect(looksLikeProductUrl(new URL(u)), u).toBe(false);
    const yes = ["https://x.in/products/rice-face-wash-150ml", "https://www.lenskart.com/john-jacobs-jj-e11686-c6-eyeglasses.html",
      "https://www.manyavar.com/en-in/brooch/ruby-red-brooch/UC100002.html", "https://x.in/tamara-white-fantasy-multiutility-bin.html"];
    for (const u of yes) expect(looksLikeProductUrl(new URL(u)), u).toBe(true);
  });
  it("retries once when a store answers 402 (paused store or temporary block)", async () => {
    let calls = 0;
    const fetcher: Fetcher = async (url) => {
      if (url === "https://shop.test" || url === "https://shop.test/") { calls++; return calls === 1 ? { status: 402, url, text: "" } : { status: 200, url: "https://shop.test/", text: "<html></html>" }; }
      return { status: 404, url, text: "" };
    };
    const res = await checkStoreUrl("https://shop.test", fetcher, { retryDelayMs: 1 });
    expect(calls).toBe(2);
    expect(res.reachable).toBe(true);
  });
});

describe("product data message when no product markup is found", () => {
  it("does not name a disclosure or policy page; says how many pages were checked", async () => {
    const pages: Record<string, string> = {
      "https://shop.test": "<html><body>home</body></html>",
      "https://shop.test/": "<html><body>home</body></html>",
      "https://shop.test/sitemap.xml": '<sitemapindex><sitemap><loc>https://shop.test/product-sitemap.xml</loc></sitemap></sitemapindex>',
      "https://shop.test/product-sitemap.xml":
        "<urlset><url><loc>https://shop.test/investors/sebi-disclosure-2024.html</loc></url><url><loc>https://shop.test/privacy-policy</loc></url></urlset>",
      "https://shop.test/investors/sebi-disclosure-2024.html": "<html>disclosure</html>",
      "https://shop.test/privacy-policy": "<html>privacy</html>",
    };
    const fetcher: Fetcher = async (url) => (pages[url] !== undefined ? { status: 200, url, text: pages[url] } : { status: 404, url, text: "" });
    const res = await checkStoreUrl("https://shop.test", fetcher, { retryDelayMs: 1 });
    const pd = res.checks.find((c) => c.key === "product_data")!;
    expect(pd.status).toBe("fail");
    expect(pd.detail).not.toMatch(/sebi|privacy/i);
    expect(pd.detail).toMatch(/^Checked 2 pages from the store; none had Product markup\.$/);
  });
  it("treats investor and disclosure pages as non-product URLs", async () => {
    const { looksLikeProductUrl } = await import("../src/check.js");
    for (const u of ["https://x.in/investors/annual-report-2024.html", "https://x.in/sebi-disclosure-2023.html", "https://x.in/csr-policy-2024.html"])
      expect(looksLikeProductUrl(new URL(u)), u).toBe(false);
    expect(looksLikeProductUrl(new URL("https://x.in/products/investor-gift-box"))).toBe(true);
  });
});
