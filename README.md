# OpenHaat

**Make Indian merchants readable by AI shopping agents.**

*A haat is India's traditional open market. OpenHaat is an open one for AI agents.*

Shoppers now ask ChatGPT, Gemini and other assistants what to buy. Those agents read
structured data through open protocols: [UCP](https://ucp.dev) (Google, Shopify and
partners) and [ACP](https://agenticcommerce.dev) (OpenAI, Stripe). Most Indian sellers keep
their catalog in Excel, Tally or marketplace sheets, so agents can't see them.

OpenHaat turns a product sheet into everything an agent needs, and checks what is missing:

- **Score** a catalog or a live store from 0 to 100, with plain-English fixes
- **Convert** Excel/CSV into UCP products, an ACP feed, schema.org product pages, `llms.txt` and a sitemap
- **India essentials** built in: MRP, HSN, GST, net quantity, country of origin, FSSAI and veg/non-veg,
  manufacturer/packer, pincode delivery, COD, returns ([open India extension](spec/india-extension/v0.1))
- **Serve** any catalog as a live **UCP catalog endpoint** over MCP (`search_catalog`, `lookup_catalog`, `get_product`)
- **MCP tools** so Claude, Cursor and other assistants can score and convert catalogs for you

Everything is validated against the official ACP (`2026-04-17`) and UCP (`2026-08-25`) JSON Schemas in CI.

> An open project by [Fajfield](https://fajfield.com). Apache-2.0.

**New: [State of Agent Readiness in India](https://openhaat.dev/report/)**, a check of 100 Indian
online stores. Shopify stores average 92/100 for AI agents, other platforms 53. Only 20% include barcodes.
Full results and raw data are open.

## Try it in 30 seconds

```bash
npx openhaat init                      # creates openhaat-catalog.csv (opens in Excel)
npx openhaat score openhaat-catalog.csv
npx openhaat check yourstore.in        # audit a live website
```

Or use the website: upload a sheet (it never leaves your browser) or enter a store URL.

## Convert a catalog

```bash
npx openhaat convert products.xlsx \
  --store-name "Desi Kitchen" \
  --base-url https://desikitchen.github.io \
  --openhaat-server https://openhaat.dev \
  --out site
```

The `site/` folder:

| File | What it is |
|---|---|
| `index.html`, `p/*.html` | Product pages with schema.org `Product` JSON-LD (MRP as list price, GTIN, origin, returns) |
| `feeds/ucp-products.json` | UCP products and variants, India details in `metadata["dev.openhaat.india"]` |
| `feeds/acp-products.json` | ACP product feed (`UpsertProductsRequest`) |
| `feeds/openhaat-india.json` | Full India extension per variant |
| `.well-known/ucp` | UCP business profile pointing to a live MCP endpoint (when `--openhaat-server` or `--mcp-endpoint` is set) |
| `llms.txt`, `robots.txt`, `sitemap.xml` | Discovery for AI assistants and crawlers |

Host it on GitHub Pages, Cloudflare Pages, Netlify or any web server.

### Column names

OpenHaat recognises the headers sellers actually use: `Product Name`, `Item Name`, `Selling Price (₹)`,
`MRP (Rs.)`, `EAN/UPC`, `HSN`, `GST Rate (%)`, `Net Wt`, `FSSAI Lic No`, `Veg/Non-Veg`, `Style Code`,
`Main Image URL`, `Other Image URL 1`… It finds the header row below template instructions, restores
barcodes that Excel turned into `8.90123E+12`, and puts back leading zeros Excel drops from HSN codes.
Rows sharing a `Group ID` / `Style Code` become variants of one product.

Start from the template (`npx openhaat init`) or the [examples](examples/).

## UCP endpoint

UCP agents find a merchant through `/.well-known/ucp`, which points to a live endpoint. A static site
can't be one, so the OpenHaat server provides it for any published feed:

```
POST https://<openhaat-server>/ucp/mcp?feed=https://yourstore.github.io/feeds/ucp-products.json
```

It implements the UCP Catalog MCP binding: `search_catalog` (text, category, price in paise and
`context.postal_code` delivery filtering), `lookup_catalog` (product ID, variant ID, SKU or GTIN) and
`get_product`. Try the demo store at `/demo/` on any OpenHaat server.

## Use it with AI assistants (MCP)

OpenHaat is an MCP server, so Claude, ChatGPT, Cursor and other assistants can run its tools for you.
Try asking: *"Use OpenHaat to check mamaearth.in"* or *"Score my catalog and tell me what to fix."*

**Hosted (no install):** add a custom connector with this URL.

```
https://openhaat.dev/mcp
```

In Claude: Settings → Connectors → Add custom connector. Other clients: add it as a remote MCP server
(Streamable HTTP).

**Local** (can read and write catalog files on your machine):

```json
{
  "mcpServers": {
    "openhaat": { "command": "npx", "args": ["-y", "@openhaat/mcp"] }
  }
}
```

Add `"--catalog", "products.xlsx"` to the args to also serve that catalog through the UCP tools.

| Tool | What it does |
|---|---|
| `check_store_url` | Scores a live store: product markup, barcodes, UCP profile, robots.txt, llms.txt, sitemap |
| `check_store_trust` | Lists verifiable trust signals: domain age, policies, contact details, address, GSTIN check digit, grievance officer, lookalike domains |
| `score_catalog` | Finds missing or invalid fields in a CSV/Excel catalog, with fixes |
| `convert_catalog` | Converts a catalog to UCP products, an ACP feed and schema.org JSON-LD |
| `get_catalog_template` | Returns a starter catalog sheet with the right columns |

## Packages

| Package | |
|---|---|
| [`openhaat`](packages/cli) | CLI: `init`, `score`, `validate`, `convert`, `check`, `report` |
| [`@openhaat/core`](packages/core) | Library: read, validate, score, export (works in Node and browsers) |
| [`@openhaat/mcp`](packages/mcp) | MCP server (stdio) and tool registrations |
| [`packages/worker`](packages/worker) | Cloudflare Worker: website, store-check API, `/mcp`, `/ucp/mcp`, demo store (production) |
| [`packages/server`](packages/server) | Same features as a Node server + Docker, for self-hosting |
| [`packages/web`](packages/web) | Agent Readiness Score website |
| [`spec/india-extension`](spec/india-extension/v0.1) | OpenHaat India Commerce Extension v0.1 (draft) |

## Develop

Requires Node 20+ and pnpm.

```bash
pnpm install
pnpm build
pnpm test
node packages/server/dist/main.js    # Node server on http://localhost:8787
cd packages/worker && npx wrangler dev   # Cloudflare Worker on http://localhost:8787
```

Deploy to Cloudflare: `cd packages/worker && npx wrangler deploy` (see docs/LAUNCH.md).

Run the server with Docker: `docker build -t openhaat . && docker run -p 8787:8787 -e PUBLIC_URL=http://localhost:8787 openhaat`.

## Store readiness report

```bash
npx openhaat report stores.txt --out report   # one URL per line, optional ", Name"
```

Writes `results.csv`, `results.json` and a Markdown summary you can publish. The December 2026 edition,
with its store list and data, is at [openhaat.dev/report](https://openhaat.dev/report/) and in
[`packages/web/report-data`](packages/web/report-data).

## Status

v0.1 is the first public release. Catalog discovery (search, lookup, product detail) is supported;
checkout and payments are out of scope for now and are best handled by payment partners.
The India extension is a draft: please open a Discussion to propose changes.

OpenHaat's checks are data-quality guidance, not legal or tax advice. Sellers remain responsible for
their declarations (MRP, HSN, GST, FSSAI and others).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Good first issues: header mappings for more marketplace
templates, more India validation rules, translations of fix messages.
