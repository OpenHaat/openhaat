// Builds the public report page at /report/ from a report run.
// Usage: node scripts/build-report.mjs [report-data/<edition>]
// Input:  results.json, results.csv and stores.txt from `openhaat report stores.txt`
// Output: public/report/index.html plus the raw data files next to it.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const dataDir = join(root, process.argv[2] ?? "report-data/2026-12");
const outDir = join(root, "public", "report");

const results = JSON.parse(readFileSync(join(dataDir, "results.json"), "utf8"));
const storesTxt = readFileSync(join(dataDir, "stores.txt"), "utf8");

// Category per store name, from the "# --- Category (n)" headings in stores.txt.
const category = new Map();
let current = "Other";
for (const line of storesTxt.split(/\r?\n/)) {
  const h = line.match(/^#\s*---\s*(.+?)\s*\(/);
  if (h) { current = h[1]; continue; }
  if (!line.trim() || line.startsWith("#")) continue;
  const name = line.split(",").slice(1).join(",").trim();
  if (name) category.set(name, current);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const check = (r, k) => r.checks.find((c) => c.key === k) ?? {};
const pass = (r, k) => check(r, k).status === "pass";
const pct = (n, d) => Math.round((100 * n) / d);
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const ok = results.filter((r) => r.reachable);
const blocked = results.filter((r) => !r.reachable);
const n = ok.length;
const shop = ok.filter((r) => r.platform === "Shopify");
const other = ok.filter((r) => r.platform !== "Shopify");
const share = (rs, k) => pct(rs.filter((r) => pass(r, k)).length, rs.length);
const brokenJson = ok.filter((r) => check(r, "product_data").status === "warn" && /syntax error/.test(check(r, "product_data").detail ?? ""));
const noPrice = ok.filter((r) => check(r, "product_data").status === "warn" && /without an offer price/.test(check(r, "product_data").detail ?? ""));
const noMarkup = ok.filter((r) => check(r, "product_data").status === "fail");
const perfect = ok.filter((r) => r.score === 100).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
const gtinStores = ok.filter((r) => pass(r, "gtin")).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
const ASSISTANTS = ["ChatGPT-User", "OAI-SearchBot", "Claude-User", "Claude-SearchBot", "Perplexity-User"];
const robotsRows = ok
  .filter((r) => check(r, "robots").status !== "pass")
  .map((r) => {
    const list = (check(r, "robots").detail ?? "").replace(/^robots\.txt blocks:\s*/, "").replace(/\.$/, "").split(/,\s*/);
    const assistants = list.some((a) => ASSISTANTS.includes(a));
    return { r, list, assistants };
  })
  .sort((a, b) => Number(b.assistants) - Number(a.assistants) || b.list.length - a.list.length);
const assistantBlockers = robotsRows.filter((x) => x.assistants).map((x) => x.r.name);
const checkedOn = new Date(results[0]?.checkedAt ?? Date.now()).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
const version = "0.1.4";
const isoDate = new Date(results[0]?.checkedAt ?? Date.now()).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

// Charts (inline SVG, no scripts).
function platformChart() {
  const rows = [
    ["UCP profile", "ucp"],
    ["Product data with price", "product_data"],
    ["llms.txt", "llms"],
    ["Valid barcode (GTIN)", "gtin"],
  ];
  const left = 200, w = 440, y0 = 70, rowH = 62, x = (v) => left + (v / 100) * w;
  const H = y0 + rows.length * rowH + 10;
  let g = "";
  rows.forEach(([label, key], i) => {
    const y = y0 + i * rowH, s = share(shop, key), o = share(other, key);
    g += `<text x="0" y="${y + 22}" class="lbl">${label}</text>`;
    g += `<rect x="${left}" y="${y + 6}" width="${x(s) - left}" height="18" class="b-shop"><title>${label}, Shopify: ${s}%</title></rect><text x="${x(s) + 6}" y="${y + 20}" class="val">${s}%</text>`;
    g += `<rect x="${left}" y="${y + 28}" width="${Math.max(x(o) - left, 1)}" height="18" class="b-other"><title>${label}, other platforms: ${o}%</title></rect><text x="${x(o) + 6}" y="${y + 42}" class="val muted">${o}%</text>`;
  });
  return `<svg viewBox="0 0 720 ${H}" role="img" aria-label="Share of stores passing each check, Shopify versus other platforms">
  <rect x="0" y="20" width="12" height="12" class="b-shop"/><text x="18" y="30" class="lbl">Shopify (${shop.length} stores)</text>
  <rect x="170" y="20" width="12" height="12" class="b-other"/><text x="188" y="30" class="lbl">Other platforms (${other.length} stores)</text>
  ${g}<line x1="${left}" x2="${left}" y1="${y0}" y2="${H - 10}" class="axis"/></svg>`;
}

function categoryChart() {
  const cats = new Map();
  for (const r of results) {
    const c = category.get(r.name) ?? "Other";
    if (!cats.has(c)) cats.set(c, { all: 0, ok: [] });
    cats.get(c).all++;
    if (r.reachable) cats.get(c).ok.push(r.score);
  }
  const rows = [...cats].filter(([, v]) => v.ok.length).map(([c, v]) => ({ c, a: avg(v.ok), k: v.ok.length, t: v.all })).sort((a, b) => b.a - a.a);
  const left = 300, w = 340, y0 = 10, rowH = 34, x = (v) => left + (v / 100) * w;
  const H = y0 + rows.length * rowH + 30, overall = avg(ok.map((r) => r.score));
  let g = "";
  rows.forEach((r, i) => {
    const y = y0 + i * rowH, near = Math.abs(x(r.a) - x(overall)) < 26;
    g += `<text x="0" y="${y + 17}" class="lbl">${esc(r.c.replace("Footwear, eyewear, watches & jewellery", "Footwear, eyewear & jewellery"))}</text>`;
    g += `<text x="${left - 10}" y="${y + 17}" class="val muted" text-anchor="end">${r.k}/${r.t}</text>`;
    g += `<rect x="${left}" y="${y + 4}" width="${x(r.a) - left}" height="20" class="${r.a < 50 ? "b-shop" : "b-other"}"><title>${esc(r.c)}: average ${r.a.toFixed(1)}</title></rect>`;
    g += `<text x="${(near ? Math.max(x(r.a), x(overall)) : x(r.a)) + 6}" y="${y + 18}" class="val">${Math.round(r.a)}</text>`;
  });
  return `<svg viewBox="0 0 720 ${H}" role="img" aria-label="Average readiness score by category">${g}
  <line x1="${x(overall)}" x2="${x(overall)}" y1="${y0}" y2="${H - 26}" class="ref"/><text x="${x(overall) + 4}" y="${H - 8}" class="val muted">All stores: ${Math.round(overall)}</text>
  <line x1="${left}" x2="${left}" y1="${y0}" y2="${H - 26}" class="axis"/></svg>`;
}

const SHORT = { "Footwear, eyewear, watches & jewellery": "Footwear & jewellery", "Marketplaces & large retailers": "Marketplaces", "Home, furniture & kitchen": "Home & kitchen", "Health, wellness & baby": "Health & baby", "Beauty & personal care": "Beauty", "Electronics & appliances": "Electronics", "Fashion & apparel": "Fashion", "Food & beverage": "Food", "Newer D2C brands": "Newer D2C" };
const yn = (b) => (b ? `<td class="y">Yes</td>` : `<td class="n">No</td>`);
function tableRows() {
  const sorted = [...ok].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  let h = "";
  for (const r of sorted) {
    const pd = check(r, "product_data");
    const pdCell = pd.status === "pass" ? `<td class="y">Yes</td>` : pd.status === "warn" ? `<td class="w">${/syntax/.test(pd.detail) ? "JSON error" : "No price"}</td>` : `<td class="n">No</td>`;
    h += `<tr><td>${esc(r.name)}</td><td>${esc(SHORT[category.get(r.name)] ?? "")}</td><td>${esc(r.platform ?? "Other")}</td><td class="num">${r.score}</td>${pdCell}${yn(pass(r, "gtin"))}${yn(pass(r, "ucp"))}${yn(pass(r, "llms"))}<td class="${pass(r, "robots") ? "y" : "w"}">${pass(r, "robots") ? "All" : "Some blocked"}</td></tr>\n`;
  }
  for (const r of [...blocked].sort((a, b) => a.name.localeCompare(b.name))) {
    h += `<tr class="cc"><td>${esc(r.name)}</td><td>${esc(SHORT[category.get(r.name)] ?? "")}</td><td>–</td><td colspan="6">Couldn't check</td></tr>\n`;
  }
  return h;
}
const list = (rs) => rs.map((r) => esc(r.name)).join(", ").replace(/, ([^,]*)$/, " and $1");

const html = `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>State of Agent Readiness in India · ${esc(checkedOn.replace(/^\d+ /, ""))} · OpenHaat</title>
<meta name="description" content="We checked 100 Indian online stores for AI shopping agents. Shopify stores average ${Math.round(avg(shop.map((r) => r.score)))}/100, other platforms ${Math.round(avg(other.map((r) => r.score)))}. Only ${share(ok, "gtin")}% include barcodes. Full results and open data.">
<meta property="og:title" content="State of Agent Readiness in India">
<meta property="og:description" content="Shopify stores average ${Math.round(avg(shop.map((r) => r.score)))}/100 for AI agents; other platforms ${Math.round(avg(other.map((r) => r.score)))}. Results for 100 Indian stores.">
<meta property="og:image" content="https://openhaat.dev/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="https://openhaat.dev/report/">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">
<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Report",
      "headline": "State of Agent Readiness in India",
      "url": "https://openhaat.dev/report/",
      "datePublished": isoDate,
      "inLanguage": "en-IN",
      "author": { "@type": "Organization", "name": "OpenHaat", "url": "https://openhaat.dev/" },
      "publisher": { "@type": "Organization", "name": "Fajfield", "url": "https://fajfield.com" },
      "about": "How readable Indian online stores are to AI shopping agents (UCP, schema.org Product, GTIN, robots.txt, llms.txt).",
      "abstract": `Of ${n} Indian online stores checked, the ${shop.length} on Shopify averaged ${Math.round(avg(shop.map((r) => r.score)))}/100 and the ${other.length} on other platforms averaged ${Math.round(avg(other.map((r) => r.score)))}/100. ${share(ok, "ucp")}% publish a UCP profile and ${share(ok, "gtin")}% include a valid GTIN barcode.`,
    },
    {
      "@type": "Dataset",
      "name": `Agent readiness of 100 Indian online stores (${checkedOn})`,
      "description": `Results of an automated check of 100 Indian online stores for AI shopping agent readiness: schema.org Product markup, GTIN barcodes, UCP profile, robots.txt access for AI agents, llms.txt and sitemap. ${n} stores were reachable.`,
      "url": "https://openhaat.dev/report/",
      "license": "https://creativecommons.org/licenses/by/4.0/",
      "creator": { "@type": "Organization", "name": "OpenHaat", "url": "https://openhaat.dev/" },
      "dateCreated": isoDate,
      "spatialCoverage": "India",
      "isAccessibleForFree": true,
      "distribution": [
        { "@type": "DataDownload", "encodingFormat": "application/json", "contentUrl": "https://openhaat.dev/report/results.json" },
        { "@type": "DataDownload", "encodingFormat": "text/csv", "contentUrl": "https://openhaat.dev/report/results.csv" },
      ],
    },
  ],
}).replace(/</g, "\\u003c")}</script>
<style>
:root{--ink:#1c1917;--muted:#6b6560;--line:#e7e2dc;--paper:#fffdf9;--bg:#f7f3ee;--accent:#c2410c;--good:#15803d;--warn:#b45309;--bad:#b91c1c;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;color:var(--ink);background:var(--bg);line-height:1.6}
*{box-sizing:border-box}body{margin:0}a{color:var(--accent)}
.top{display:flex;justify-content:space-between;align-items:center;padding:14px clamp(16px,4vw,40px)}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:1.15rem;color:var(--ink);text-decoration:none}
.logo{width:26px;height:26px;border-radius:7px;background:var(--accent);display:inline-block;position:relative}
.logo::after{content:"";position:absolute;left:6px;right:6px;top:7px;bottom:6px;border:2.5px solid #fff;border-bottom:0;border-radius:3px 3px 0 0}
nav{display:flex;gap:18px}nav a{color:var(--ink);text-decoration:none;font-size:.95rem}
main{max-width:860px;margin:0 auto;padding:0 clamp(16px,4vw,32px) 56px}
.eyebrow{text-transform:uppercase;letter-spacing:.08em;font-size:.78rem;color:var(--accent);font-weight:700;margin:32px 0 8px}
h1{font-size:clamp(2rem,5vw,2.9rem);line-height:1.1;margin:0 0 14px;letter-spacing:-.02em}
h2{font-size:1.45rem;margin:44px 0 10px;letter-spacing:-.01em}
.lede{font-size:1.15rem;color:#3f3a36}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:22px 0}
.stat{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:14px}
.stat b{display:block;font-size:1.7rem;line-height:1.1}.stat span{color:var(--muted);font-size:.9rem}
.panel{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:18px;margin:16px 0}
svg{width:100%;height:auto;font-size:13px}.lbl{fill:var(--ink)}.val{fill:var(--ink)}.muted{fill:var(--muted)}
.b-shop{fill:var(--accent)}.b-other{fill:#cbc3b8}.axis{stroke:#b8afa4}.ref{stroke:#8a8178;stroke-dasharray:4 3}
.cap{color:var(--muted);font-size:.85rem;margin:6px 0 0}
table{border-collapse:collapse;width:100%;font-size:.88rem;background:var(--paper)}
th,td{border-bottom:1px solid var(--line);padding:7px 8px;text-align:left;vertical-align:top}
th{position:sticky;top:0;background:#f1ebe3;font-weight:600}
td.num{font-variant-numeric:tabular-nums;font-weight:600}.y{color:var(--good)}.n{color:var(--bad)}.w{color:var(--warn)}
tr.cc td{color:var(--muted)}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:12px}
ul.check{list-style:none;padding:0}ul.check li{padding-left:28px;position:relative;margin:8px 0}
ul.check li::before{content:"";position:absolute;left:2px;top:5px;width:14px;height:14px;border:2px solid var(--accent);border-radius:4px}
.dl a{display:inline-block;margin:4px 10px 4px 0;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:var(--paper);text-decoration:none}
code{background:#efe8df;padding:1px 5px;border-radius:5px;font-size:.92em}
footer{max-width:860px;margin:0 auto;padding:24px clamp(16px,4vw,32px) 48px;color:var(--muted);font-size:.9rem;border-top:1px solid var(--line)}
</style>
</head>
<body>
<header class="top">
  <a class="brand" href="/"><span class="logo" aria-hidden="true"></span>OpenHaat</a>
  <nav><a href="/#check">Check your store</a><a href="https://github.com/openhaat/openhaat">GitHub</a></nav>
</header>
<main>
<p class="eyebrow">Report · ${esc(checkedOn)}</p>
<h1>State of Agent Readiness in India</h1>
<p class="lede">We checked 100 well-known Indian online stores to see how well AI shopping agents can read them. The platform a brand chose decides most of the answer: of ${n} stores we could check, the ${shop.length} on Shopify averaged <strong>${Math.round(avg(shop.map((r) => r.score)))}/100</strong>; the ${other.length} on other platforms averaged <strong>${Math.round(avg(other.map((r) => r.score)))}/100</strong>.</p>

<div class="stats">
  <div class="stat"><b>${Math.round(median(ok.map((r) => r.score)))}</b><span>median score out of 100</span></div>
  <div class="stat"><b>${share(ok, "product_data")}%</b><span>valid product data with price</span></div>
  <div class="stat"><b>${share(ok, "ucp")}%</b><span>publish a UCP profile</span></div>
  <div class="stat"><b>${share(ok, "gtin")}%</b><span>include a valid barcode (GTIN)</span></div>
</div>

<h2>Key findings</h2>
<ul>
  <li><strong>${ok.filter((r) => r.grade === "A").length} of ${n} stores score A.</strong> ${perfect.length} score a perfect 100.</li>
  <li><strong>${share(ok, "ucp")}% publish a UCP profile</strong>, the file that lets agents search a catalog directly: ${shop.filter((r) => pass(r, "ucp")).length} of ${shop.length} Shopify stores and ${other.filter((r) => pass(r, "ucp")).length} of ${other.length} on other platforms.</li>
  <li><strong>Only ${share(ok, "gtin")}% include a valid barcode</strong>, the number agents use to know two listings are the same product. This is the biggest gap on every platform.</li>
  <li><strong>${noMarkup.length} stores show no product data</strong> in the page an agent first receives, mostly custom-built sites that render it with JavaScript. ${brokenJson.length} more publish it with a JSON error.</li>
  <li><strong>${assistantBlockers.length} stores block the AI assistants shoppers use</strong> (${list(assistantBlockers.map((name) => ({ name })))}). ${robotsRows.length - assistantBlockers.length} more block some AI crawlers only.</li>
  <li><strong>${blocked.length} stores could not be checked</strong>, mostly large marketplaces that turn away automated visits.</li>
</ul>

<h2>Why this matters</h2>
<p>Shoppers increasingly ask an AI assistant what to buy, and the assistant answers from data it can read reliably. Two open standards define how agents talk to stores: the <a href="https://ucp.dev">Universal Commerce Protocol (UCP)</a>, backed by Google and Shopify, and the <a href="https://agenticcommerce.dev">Agentic Commerce Protocol (ACP)</a>, backed by OpenAI and Stripe. A store agents cannot read is left out of the answer.</p>
<p>Agents read four things, which this report checks: <strong>product data</strong> in the page (schema.org Product with name, price and availability), <strong>barcodes</strong> to match products across stores, a <strong>UCP profile</strong> at <code>/.well-known/ucp</code>, and <strong>access</strong>: a robots.txt that lets agents in, plus llms.txt and a sitemap.</p>

<h2>1. The platform decides most of the score</h2>
<p>Shopify now publishes a UCP profile, an llms.txt file and Product markup for every store by default, so a brand on Shopify gets most of the way without doing anything.</p>
<div class="panel">${platformChart()}<p class="cap">Share of reachable stores passing each check. OpenHaat ${version}, ${esc(checkedOn)}.</p></div>
<p>The only perfect score off Shopify is <strong>Kapiva</strong>, on BigCommerce. ${list(ok.filter((r) => r.platform !== "Shopify" && r.score >= 75 && r.name !== "Kapiva").sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)))} also have clean product markup; for them a UCP profile is the single step that would add the most.</p>

<h2>2. Barcodes are the biggest gap</h2>
<p>Only ${gtinStores.length} of ${n} stores put a valid GTIN in their product data. A GTIN is how an agent knows that the face wash on a brand's own site is the same item listed on a marketplace or a quick-commerce app. Without it, agents comparing prices fall back to stores where barcodes are present.</p>
<p>Most Indian packaged goods already carry a GS1 India barcode. The fix is usually one field in the store admin (on Shopify, the variant's Barcode field). The ${gtinStores.length} stores with valid barcodes: ${list(gtinStores)}.</p>

<h2>3. Product data that agents can't see or can't parse</h2>
<p>${noMarkup.length} stores showed no Product markup on the page an agent first receives. Most are custom-built sites, several on Next.js, whose price and name arrive only after JavaScript runs. Rendering Product JSON-LD on the server makes the catalog visible to every agent, not just the most capable.</p>
<p>${brokenJson.length ? `${list(brokenJson)} publish Product markup with a syntax error in the JSON, usually a stray brace in a theme snippet, so strict agents skip it. ` : ""}${noPrice.length ? `${list(noPrice)} have markup without an offer price.` : ""}</p>

<h2>4. Few stores block AI agents</h2>
<p>${n - robotsRows.length} of ${n} stores let every major AI agent in. Blocking <em>training crawlers</em> (GPTBot, ClaudeBot, Google-Extended) is a reasonable content choice and does not stop an assistant from shopping a store for a user. Blocking <em>assistant agents</em> (ChatGPT-User, Claude-User, Perplexity-User) removes the store from AI answers.</p>
<div class="scroll"><table><thead><tr><th>Store</th><th>What robots.txt blocks</th><th>Effect</th></tr></thead><tbody>
${robotsRows.map((x) => `<tr><td>${esc(x.r.name)}</td><td>${esc(x.list.join(", "))}</td><td>${x.assistants ? "Not visible to most AI assistants" : "Assistants can still visit"}</td></tr>`).join("\n")}
</tbody></table></div>

<h2>Results by category</h2>
<div class="panel">${categoryChart()}<p class="cap">Average score of reachable stores (checked / in list). Marketplaces are the least reliable group: many could not be checked.</p></div>

<h2>Leaders</h2>
<p>${perfect.length} stores scored a perfect 100, passing every check including valid barcodes: <strong>${list(perfect)}</strong>.</p>

<h2>Full results</h2>
<p>A low score means an outside agent could not read the data on the day we checked; it is not a judgment of the brand or its products. Any store can re-check itself at <a href="/#check">openhaat.dev</a>.</p>
<div class="scroll"><table>
<thead><tr><th>Store</th><th>Category</th><th>Platform</th><th>Score</th><th>Product data</th><th>Barcode</th><th>UCP</th><th>llms.txt</th><th>Agents allowed</th></tr></thead>
<tbody>
${tableRows()}</tbody></table></div>
<p class="dl"><a href="results.json" download>results.json</a><a href="results.csv" download>results.csv</a><a href="stores.txt" download>stores.txt</a></p>

<h2>What brands can do this week</h2>
<ul class="check">
  <li><strong>Add barcodes.</strong> Put the GS1 GTIN from each pack into the product's barcode field.</li>
  <li><strong>Render Product markup on the server</strong>, valid JSON, with name, price in INR, availability and GTIN.</li>
  <li><strong>Publish a UCP profile</strong> at <code>/.well-known/ucp</code>. On Shopify it is on by default; on other platforms OpenHaat can generate one.</li>
  <li><strong>Let assistant agents in.</strong> Allow ChatGPT-User, OAI-SearchBot, Claude-User and Perplexity-User even if training crawlers stay blocked.</li>
  <li><strong>Add an llms.txt</strong> that links to your main collections and policies.</li>
  <li><strong>Add India details</strong> agents can't guess: MRP, net quantity, veg or non-veg mark, FSSAI licence, country of origin, COD and returns, using the open <a href="/spec/india-extension/v0.1/schema.json">OpenHaat India extension</a>.</li>
</ul>

<h2>Method and limitations</h2>
<p>We picked 100 well-known Indian online stores across 9 categories, weighted toward D2C brands, and checked each on ${esc(checkedOn)} with <code>openhaat report</code> (OpenHaat ${version}). For each store the tool fetches the homepage, robots.txt, llms.txt, sitemap and <code>/.well-known/ucp</code>, then finds a product page and reads its schema.org markup. Weights: product data 30, UCP 20, agent access 15, barcodes 10, llms.txt 10, sitemap 10, HTTPS 5.</p>
<ul>
  <li><strong>One product page per store.</strong> Other pages may be better or worse.</li>
  <li><strong>No JavaScript.</strong> We read pages as a simple agent does; agents that run JavaScript may see more.</li>
  <li><strong>Blocked visits.</strong> ${blocked.length} stores turned away or timed out our requests, so they are marked "couldn't check", not scored.</li>
  <li><strong>Barcodes are checked for a valid check digit</strong>, not against the GS1 registry.</li>
  <li><strong>A snapshot.</strong> Stores change daily; a re-check may differ.</li>
</ul>
<p>Reproduce it: <code>npx openhaat@${version} report stores.txt</code>. Corrections are welcome on <a href="https://github.com/openhaat/openhaat/issues">GitHub</a> or at hello@openhaat.dev.</p>
</main>
<footer>OpenHaat is free and open source (Apache-2.0), built by <a href="https://fajfield.com">Fajfield</a>. A <em>haat</em> is India's traditional open market; OpenHaat is an open one for AI agents.</footer>
</body>
</html>
`;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "index.html"), html);
for (const f of ["results.json", "results.csv", "stores.txt"]) copyFileSync(join(dataDir, f), join(outDir, f));
// Serve the India extension schema at its $id URL.
const specSrc = join(root, "..", "..", "spec", "india-extension", "v0.1");
const specOut = join(root, "public", "spec", "india-extension", "v0.1");
mkdirSync(specOut, { recursive: true });
for (const f of ["schema.json", "README.md"]) copyFileSync(join(specSrc, f), join(specOut, f));
console.log(`Report page written: ${n} checked, ${blocked.length} couldn't check → public/report/index.html`);
