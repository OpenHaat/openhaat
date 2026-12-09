# @openhaat/core

Read Indian product catalogs, validate and score them, and export UCP products, ACP feeds,
schema.org JSON-LD and agent-ready static sites. Works in Node and browsers.

```ts
import { readCsv, scoreCatalog, toUcpProducts, toAcpProducts, buildSite } from "@openhaat/core";

const catalog = readCsv(csvText);              // or readRows(rows) for any spreadsheet reader
const { score, issues } = scoreCatalog(catalog);
const ucp = toUcpProducts(catalog, { store: { name: "My Store" } });
const acp = toAcpProducts(catalog, { store: { name: "My Store" } });
const files = buildSite(catalog, { store: { name: "My Store" }, baseUrl: "https://mystore.github.io" });
```

Also: `checkStoreUrl(url, fetcher)`, `searchCatalog` / `lookupCatalog` / `getProduct` (UCP catalog
operations), `indiaExtension(item)`. Targets UCP `2026-08-25` and ACP `2026-04-17`; tests validate
against the official schemas. India extension schema ships at `@openhaat/core/schema/india-v0.1.json`.

Docs: https://github.com/openhaat/openhaat · Apache-2.0 · by Fajfield.
