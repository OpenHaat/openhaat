# Changelog

## 0.2.1 — 2026-12-11

- Store checker: when no Product markup is found, the result no longer names an unrelated page (such as an investor or disclosure page). It names a page only if it looks like a single product, otherwise it says how many pages were checked. Scores are unchanged.
- Store checker: investor, SEBI disclosure, annual report and CSR pages are never treated as product pages.
- Releases are published from GitHub Actions with npm trusted publishing, after approval in the protected `npm` environment.

## 0.2.0 — 2026-12-11

- **Store trust signals** (`checkStoreTrust` in `@openhaat/core`, MCP tool `check_store_trust`, `GET /api/trust`): domain age (RDAP), HTTPS, return/refund, shipping, privacy and terms pages, contact details, business address with PIN code, registered company name or GSTIN with check-digit validation, grievance officer, discount levels (Shopify) and lookalike domains of known Indian brands. Reports evidence only, never a verdict.
- **Report a store** page (`/report-a-store/`, `POST /api/store-report`): reports are saved privately to D1 for review and never published as-is. Optional Cloudflare Turnstile (`TURNSTILE_SECRET`).
- Website shows trust signals under every store check. Trust checks are saved to D1 (`store_trust`), one row per store.

## 0.1.7 — 2026-12-11

- Store checker: skips index, terms, contact, about, reviews and category pages when looking for a product page; bare `.html` pages count only if the name looks like a product.
- Store checker: retries once when a store answers 402, 409, 423, 429 or 503 (paused stores and short-lived blocks), and says so when it still fails.

- Website and hosted MCP server save each store check (store address and result only) to Cloudflare D1, one row per store plus one score per store per day. See `docs/DATA.md`.
- Website: "Need help fixing this?" box under check results.

## 0.1.6 — 2026-12-10

- MCP: every tool argument now has a description (agents choose tools and fill arguments from these), and the server advertises a title, website and icons. A test enforces documented arguments.
- MCP Registry listing (`server.json`) includes icons.

## 0.1.5 — 2026-12-10

- `@openhaat/mcp` is listed in the official MCP Registry as `io.github.OpenHaat/openhaat` (`mcpName` in package.json, `packages/mcp/server.json`), with the hosted endpoint `https://openhaat.dev/mcp` as a remote.
- Website: `/report/` page, `sitemap.xml`, `robots.txt` that allows AI agents, schema.org structured data.

## 0.1.4 — 2026-12-10

- Product JSON-LD that is not valid JSON (for example a stray closing brace) is now found and repaired where possible, and reported as a warning: strict agents skip invalid JSON-LD, so the store gets a specific fix instead of "no Product markup".
- Product links that redirect to the homepage or another site (discontinued products) are skipped, and the checker moves on to the next product.
- Recognises product URLs ending in `/<id>/buy`.
- Added `scripts/debug-page.mjs`, which shows the JSON-LD a page serves to the checker and to a browser.

## 0.1.3 — 2026-12-10

- Store checker reads JSON-LD the way browsers and search engines do: unquoted `type=application/ld+json` in minified HTML, raw newlines or tabs inside strings, invalid escapes and trailing commas are now tolerated.
- `@type` matching accepts full schema.org IRIs (`http://schema.org/Product`) and any letter case.
- Found while spot-checking the State of Agent Readiness in India report (Snitch, Fire-Boltt).

## 0.1.2 (December 2026)

- Store checker tries up to six candidate product pages across homepage links, Shopify `products.json` and product sitemaps (in that order) before reporting missing Product markup. Fixes stores whose homepage links point to category pages.
- GTIN check now requires a valid GS1 barcode number; a SKU or placeholder in the `gtin` field is reported as a warning.

## 0.1.1 (December 2026)

Store checker fixes found while running the first India readiness report:

- Product page discovery no longer mistakes theme assets (e.g. Shopify `/cdn/shop/files/...png`) for product pages.
- Follows redirects (e.g. `brand.in` → `www.brand.in`) before matching links and checking `/.well-known` files.
- Uses Shopify's public `products.json` and child sitemaps with query strings to find a product page.
- Tries up to three product pages before reporting missing Product markup.
- Detects GTINs placed inside `offers`.

## 0.1.0 (December 2026)

First public release.

- `@openhaat/core`: read Excel/CSV/JSON catalogs with Indian header detection; validation and 0–100 readiness score; exports to UCP products (2026-08-25), ACP product feed (2026-04-17), schema.org JSON-LD, static site, llms.txt; store URL checker; in-memory UCP catalog search/lookup.
- `openhaat` CLI: `init`, `score`, `validate`, `convert`, `check`, `report`.
- `@openhaat/mcp`: stdio MCP server with OpenHaat tools and UCP catalog tools.
- Server: website, `/api/check`, `/mcp`, `/ucp/mcp?feed=`, demo store, SSRF protection.
- Spec: OpenHaat India Commerce Extension v0.1 (draft).
