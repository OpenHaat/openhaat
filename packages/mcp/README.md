# @openhaat/mcp

MCP server for OpenHaat.

```json
{ "mcpServers": { "openhaat": { "command": "npx", "args": ["-y", "@openhaat/mcp"] } } }
```

Tools: `score_catalog`, `convert_catalog` (can write a static site), `check_store_url`, `get_catalog_template`.

Serve a catalog as a UCP catalog (`search_catalog`, `lookup_catalog`, `get_product`, following the
UCP Catalog MCP binding):

```json
{ "mcpServers": { "my-store": { "command": "npx", "args": ["-y", "@openhaat/mcp", "--catalog", "/path/products.xlsx", "--store-name", "My Store"] } } }
```

Library: `createOpenHaatServer`, `createUcpCatalogServer`, `registerOpenHaatTools`, `registerUcpCatalogTools`.

Docs: https://github.com/openhaat/openhaat · Apache-2.0 · by Fajfield.
