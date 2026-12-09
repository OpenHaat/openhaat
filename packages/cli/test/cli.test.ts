import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCatalog } from "../src/load.js";

const root = resolve(__dirname, "../../..");
const cli = resolve(__dirname, "../dist/cli.js");
const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });

describe("loadCatalog", () => {
  it("reads .xlsx and .csv the same way", async () => {
    const x = await loadCatalog(join(root, "examples/grocery.xlsx"));
    const c = await loadCatalog(join(root, "examples/grocery.csv"));
    expect(x.items.length).toBe(8);
    expect(x.items.map((i) => [i.id, i.price?.amount, i.gtin, i.hsnCode])).toEqual(c.items.map((i) => [i.id, i.price?.amount, i.gtin, i.hsnCode]));
  });
});

describe("cli", () => {
  it("scores as JSON", () => {
    const out = JSON.parse(run("score", join(root, "examples/grocery.csv"), "--json"));
    expect(out.score).toBeGreaterThanOrEqual(85);
  });

  it("validate exits 1 on errors", () => {
    let code = 0;
    try {
      run("validate", join(root, "examples/messy-marketplace-export.csv"));
    } catch (e: any) {
      code = e.status;
    }
    expect(code).toBe(1);
  });

  it("converts to a static site", () => {
    const dir = mkdtempSync(join(tmpdir(), "openhaat-"));
    run("convert", join(root, "examples/apparel.csv"), "--store-name", "Bagru Weaves", "--out", dir, "--base-url", "https://bagru.example", "--openhaat-server", "https://openhaat.dev");
    expect(existsSync(join(dir, "index.html"))).toBe(true);
    const profile = JSON.parse(readFileSync(join(dir, ".well-known/ucp"), "utf8"));
    expect(profile.ucp.services["dev.ucp.shopping"][0].endpoint).toBe(
      "https://openhaat.dev/ucp/mcp?feed=" + encodeURIComponent("https://bagru.example/feeds/ucp-products.json"),
    );
  });

  it("init refuses to overwrite", () => {
    const dir = mkdtempSync(join(tmpdir(), "openhaat-"));
    const f = join(dir, "c.csv");
    run("init", "--out", f);
    expect(readFileSync(f, "utf8")).toContain("Product Name");
    expect(() => run("init", "--out", f)).toThrow();
  });
});
