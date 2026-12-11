#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Command } from "commander";
import {
  buildSite, checkStoreUrl, scoreCatalog, templateCsv, validateCatalog,
  type Issue, type StoreCheckResult, type StoreInfo,
} from "@openhaat/core";
import { loadCatalog } from "./load.js";
import { nodeFetcher } from "./fetcher.js";

const VERSION = "0.1.7";
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string) => (s: string | number) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = c("1"), dim = c("2"), red = c("31"), green = c("32"), yellow = c("33"), cyan = c("36");

function bar(score: number, width = 24): string {
  const filled = Math.round((score / 100) * width);
  const color = score >= 85 ? green : score >= 55 ? yellow : red;
  return color("█".repeat(filled)) + dim("░".repeat(width - filled));
}

function rowsText(rows: number[]): string {
  if (!rows.length) return "";
  const shown = rows.slice(0, 8).join(", ");
  return rows.length > 8 ? `rows ${shown} … (+${rows.length - 8} more)` : rows.length === 1 ? `row ${shown}` : `rows ${shown}`;
}

function printIssues(issues: Issue[], limit = 12) {
  const icon = { error: red("✖"), warning: yellow("▲"), info: cyan("•") };
  for (const i of issues.slice(0, limit)) {
    console.log(`  ${icon[i.severity]} ${i.message} ${dim(rowsText(i.rows))}`);
    if (i.fix) console.log(`    ${dim("→ " + i.fix)}`);
  }
  if (issues.length > limit) console.log(dim(`  … ${issues.length - limit} more. Use --json to see everything.`));
}

function storeFrom(o: Record<string, string | undefined>): StoreInfo {
  return {
    name: o.storeName ?? "My Store",
    baseUrl: o.baseUrl,
    gstin: o.gstin,
    returnPolicyUrl: o.returnPolicyUrl,
    shippingPolicyUrl: o.shippingPolicyUrl,
    privacyPolicyUrl: o.privacyPolicyUrl,
    termsUrl: o.termsUrl,
    contactEmail: o.email,
    contactPhone: o.phone,
  };
}

async function fail(e: unknown): Promise<never> {
  console.error(red(`Error: ${e instanceof Error ? e.message : String(e)}`));
  process.exit(2);
}

const program = new Command();
program
  .name("openhaat")
  .description("Make your product catalog readable by AI shopping agents (UCP, ACP, schema.org) — built for India.")
  .version(VERSION);

program
  .command("init")
  .description("Create a catalog template (CSV, opens in Excel and Google Sheets)")
  .option("-o, --out <file>", "file to create", "openhaat-catalog.csv")
  .option("--empty", "header row only, no example row")
  .action(async (o) => {
    if (existsSync(o.out)) return fail(`${o.out} already exists.`);
    await writeFile(o.out, templateCsv(!o.empty));
    console.log(`${green("✔")} Created ${bold(o.out)}. Fill in one product per row, then run: ${cyan(`openhaat score ${o.out}`)}`);
  });

program
  .command("score")
  .description("Score how ready a catalog is for AI shopping agents (0–100), with fixes")
  .argument("<file>", "catalog file: .xlsx, .csv or .json")
  .option("--sheet <name>", "sheet name or number for .xlsx")
  .option("--store-name <name>", "store name")
  .option("--json", "print JSON")
  .action(async (file, o) => {
    const catalog = await loadCatalog(file, o.sheet).catch(fail);
    const res = scoreCatalog(catalog, o.storeName ? { name: o.storeName } : undefined);
    if (o.json) return console.log(JSON.stringify({ ...res, columnMap: catalog.columnMap }, null, 2));
    console.log();
    console.log(`  ${bold("Agent readiness")}  ${bar(res.score)}  ${bold(`${res.score}/100`)}  grade ${bold(res.grade)}`);
    console.log(dim(`  ${res.itemCount} rows · ${res.productCount} products`));
    console.log();
    for (const cat of res.categories) console.log(`  ${cat.label.padEnd(48)} ${bar(cat.score, 12)} ${String(cat.score).padStart(3)}`);
    const unknown = Object.entries(catalog.columnMap).filter(([, f]) => !f).map(([h]) => h);
    if (unknown.length) console.log(dim(`\n  Columns not used: ${unknown.join(", ")}`));
    if (res.issues.length) {
      console.log(`\n  ${bold("Top fixes")}`);
      printIssues(res.issues);
    }
    console.log(`\n  Next: ${cyan(`openhaat convert ${file} --store-name "Your Store" --out site`)}\n`);
  });

program
  .command("validate")
  .description("List every problem in a catalog. Exits with code 1 if there are errors")
  .argument("<file>", "catalog file: .xlsx, .csv or .json")
  .option("--sheet <name>", "sheet name or number for .xlsx")
  .option("--json", "print JSON")
  .action(async (file, o) => {
    const catalog = await loadCatalog(file, o.sheet).catch(fail);
    const issues = validateCatalog(catalog);
    if (o.json) console.log(JSON.stringify(issues, null, 2));
    else {
      const errors = issues.filter((i) => i.severity === "error").length;
      console.log(`\n  ${catalog.items.length} rows · ${errors ? red(`${errors} errors`) : green("no errors")} · ${issues.length - errors} warnings/tips\n`);
      printIssues(issues, 1000);
      console.log();
    }
    process.exitCode = issues.some((i) => i.severity === "error") ? 1 : 0;
  });

program
  .command("convert")
  .description("Generate an agent-ready static site: product pages with JSON-LD, UCP/ACP feeds, llms.txt, sitemap")
  .argument("<file>", "catalog file: .xlsx, .csv or .json")
  .requiredOption("--store-name <name>", "store name shown to shoppers and agents")
  .option("-o, --out <dir>", "output folder", "site")
  .option("--base-url <url>", "public URL where the folder will be hosted (recommended)")
  .option("--mcp-endpoint <url>", "live MCP endpoint serving this catalog; adds /.well-known/ucp")
  .option("--openhaat-server <url>", "OpenHaat server URL; builds the MCP endpoint from --base-url automatically")
  .option("--gstin <gstin>", "seller GSTIN")
  .option("--return-policy-url <url>")
  .option("--shipping-policy-url <url>")
  .option("--privacy-policy-url <url>")
  .option("--terms-url <url>")
  .option("--email <email>", "store contact email")
  .option("--phone <phone>", "store contact phone")
  .option("--sheet <name>", "sheet name or number for .xlsx")
  .action(async (file, o) => {
    const catalog = await loadCatalog(file, o.sheet).catch(fail);
    const base = o.baseUrl?.replace(/\/+$/, "");
    let mcpEndpoint: string | undefined = o.mcpEndpoint;
    if (!mcpEndpoint && o.openhaatServer) {
      if (!base) return fail("--openhaat-server needs --base-url so the server can find your feed.");
      mcpEndpoint = `${o.openhaatServer.replace(/\/+$/, "")}/ucp/mcp?feed=${encodeURIComponent(`${base}/feeds/ucp-products.json`)}`;
    }
    const store = storeFrom(o);
    const files = buildSite(catalog, { store, baseUrl: base, mcpEndpoint });
    const out = resolve(o.out);
    for (const [path, content] of files) {
      const full = join(out, path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, content);
    }
    const res = scoreCatalog(catalog, store);
    const pages = Array.from(files.keys()).filter((f) => f.startsWith("p/")).length;
    console.log(`\n  ${green("✔")} Wrote ${files.size} files to ${bold(o.out)} (${pages} product pages)`);
    console.log(`  Readiness score: ${bold(`${res.score}/100`)} (grade ${res.grade}). Run ${cyan(`openhaat score ${file}`)} for fixes.`);
    console.log(`\n  ${bold("Next steps")}`);
    console.log(`  1. Host the "${o.out}" folder (GitHub Pages, Cloudflare Pages, Netlify or your server).`);
    if (!base) console.log(`  2. Re-run with ${cyan("--base-url https://your-site")} so links and the sitemap are absolute.`);
    if (!mcpEndpoint) console.log(`  ${base ? 2 : 3}. To appear as a UCP merchant, add ${cyan("--openhaat-server <url>")} or ${cyan("--mcp-endpoint <url>")}.`);
    console.log();
  });

function printCheck(r: StoreCheckResult) {
  const icon = { pass: green("✔"), warn: yellow("▲"), fail: red("✖"), info: cyan("•") };
  console.log(`\n  ${bold(r.url)}${r.platform ? dim(`  (${r.platform})`) : ""}`);
  console.log(`  ${bold("Agent readiness")}  ${bar(r.score)}  ${bold(`${r.score}/100`)}  grade ${bold(r.grade)}\n`);
  for (const ch of r.checks) {
    console.log(`  ${icon[ch.status]} ${ch.label.padEnd(42)} ${dim(ch.detail)}`);
    if (ch.fix && ch.status !== "pass") console.log(`    ${dim("→ " + ch.fix)}`);
  }
  console.log();
}

program
  .command("check")
  .description("Check how readable a live store website is for AI shopping agents")
  .argument("<url>", "store URL, e.g. mystore.in")
  .option("--json", "print JSON")
  .action(async (url, o) => {
    const r = await checkStoreUrl(url, nodeFetcher()).catch(fail);
    if (o.json) console.log(JSON.stringify(r, null, 2));
    else printCheck(r);
  });

program
  .command("report")
  .description("Check many stores (one URL per line) and write CSV, JSON and a Markdown summary")
  .argument("<file>", "text file with one store URL per line (optional name after a comma)")
  .option("-o, --out <dir>", "output folder", "report")
  .option("--concurrency <n>", "parallel checks", "3")
  .action(async (file, o) => {
    const lines = (await readFile(file, "utf8").catch(fail)).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const entries = lines.map((l) => {
      const [url, ...name] = l.split(",");
      return { url: url.trim(), name: name.join(",").trim() || url.trim() };
    });
    const results: (StoreCheckResult & { name: string })[] = [];
    let next = 0;
    const fetcher = nodeFetcher();
    const worker = async () => {
      while (next < entries.length) {
        const e = entries[next++];
        const r = await checkStoreUrl(e.url, fetcher).catch((err) => ({ url: e.url, checkedAt: new Date().toISOString(), reachable: false, score: 0, grade: "F" as const, checks: [{ key: "reachable", label: "Store reachable", status: "fail" as const, weight: 100, detail: String(err) }] }));
        results.push({ ...r, name: e.name });
        console.log(`  ${String(results.length).padStart(3)}/${entries.length}  ${String(r.score).padStart(3)}  ${e.name}`);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Number(o.concurrency) || 3) }, worker));
    results.sort((a, b) => b.score - a.score);
    await mkdir(o.out, { recursive: true });
    await writeFile(join(o.out, "results.json"), JSON.stringify(results, null, 2));
    const keys = ["product_data", "gtin", "ucp", "acp", "llms", "robots", "sitemap", "https"];
    const csv = [["name", "url", "platform", "score", "grade", ...keys].join(",")];
    for (const r of results) {
      const st = (k: string) => r.checks.find((x) => x.key === k)?.status ?? (r.reachable ? "" : "unreachable");
      csv.push([r.name, r.url, r.platform ?? "", r.score, r.grade, ...keys.map(st)].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
    }
    await writeFile(join(o.out, "results.csv"), csv.join("\n") + "\n");
    await writeFile(join(o.out, "report.md"), markdownReport(results));
    console.log(`\n  ${green("✔")} Wrote ${o.out}/results.csv, results.json and report.md\n`);
  });

function markdownReport(results: (StoreCheckResult & { name: string })[]): string {
  const ok = results.filter((r) => r.reachable);
  const avg = ok.length ? Math.round(ok.reduce((s, r) => s + r.score, 0) / ok.length) : 0;
  const pct = (k: string) => (ok.length ? Math.round((ok.filter((r) => r.checks.find((c) => c.key === k)?.status === "pass").length / ok.length) * 100) : 0);
  const blocked = ok.filter((r) => r.checks.find((c) => c.key === "robots")?.status !== "pass").length;
  return `# Agent Readiness Report

Checked ${results.length} stores on ${new Date().toISOString().slice(0, 10)} with [OpenHaat](https://github.com/openhaat/openhaat) ${VERSION}.
${results.length - ok.length ? `${results.length - ok.length} could not be reached and are excluded from averages.\n` : ""}
## Headline numbers

| Measure | Result |
|---|---|
| Average readiness score | **${avg}/100** |
| Product pages with schema.org Product + price | ${pct("product_data")}% |
| Product data with barcodes (GTIN) | ${pct("gtin")}% |
| Publish a UCP profile (/.well-known/ucp) | ${pct("ucp")}% |
| Publish llms.txt | ${pct("llms")}% |
| Block one or more AI agents in robots.txt | ${ok.length ? Math.round((blocked / ok.length) * 100) : 0}% |
| Have a sitemap | ${pct("sitemap")}% |

## Ranking

| # | Store | Platform | Score |
|---|---|---|---|
${results.map((r, i) => `| ${i + 1} | ${r.name} | ${r.platform ?? "—"} | ${r.reachable ? `${r.score} (${r.grade})` : "unreachable"} |`).join("\n")}

## Method

Each store's homepage, robots.txt, sitemap, one product page, /.well-known/ucp, /.well-known/acp.json and /llms.txt
were fetched once. Scores weight: product structured data 30, UCP profile 20, robots.txt access 15, GTIN 10, llms.txt 10,
sitemap 10, HTTPS 5. Results reflect public pages at the time of checking; stores may block automated checks.
`;
}

program.parseAsync().catch(fail);
