# Changelog

## 0.1.0 (December 2026)

First public release.

- `@openhaat/core`: read Excel/CSV/JSON catalogs with Indian header detection; validation and 0–100 readiness score; exports to UCP products (2026-08-25), ACP product feed (2026-04-17), schema.org JSON-LD, static site, llms.txt; store URL checker; in-memory UCP catalog search/lookup.
- `openhaat` CLI: `init`, `score`, `validate`, `convert`, `check`, `report`.
- `@openhaat/mcp`: stdio MCP server with OpenHaat tools and UCP catalog tools.
- Server: website, `/api/check`, `/mcp`, `/ucp/mcp?feed=`, demo store, SSRF protection.
- Spec: OpenHaat India Commerce Extension v0.1 (draft).
