# openhaat

Make your product catalog readable by AI shopping agents (UCP, ACP, schema.org), built for India.

```bash
npx openhaat init                         # catalog template (CSV, opens in Excel)
npx openhaat score products.xlsx          # 0–100 readiness score with fixes
npx openhaat validate products.xlsx       # every problem; exit code 1 on errors
npx openhaat convert products.xlsx --store-name "My Store" --base-url https://mystore.github.io --out site
npx openhaat check mystore.in             # audit a live website
npx openhaat report stores.txt            # audit many stores → CSV, JSON, Markdown
```

`convert` options: `--openhaat-server <url>` or `--mcp-endpoint <url>` (adds `/.well-known/ucp`),
`--gstin`, `--return-policy-url`, `--shipping-policy-url`, `--privacy-policy-url`, `--terms-url`,
`--email`, `--phone`, `--sheet`.

Reads `.xlsx`, `.csv`, `.tsv` and `.json`. Docs: https://github.com/openhaat/openhaat · Apache-2.0 · by Fajfield.
