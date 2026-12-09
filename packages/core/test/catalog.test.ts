import { describe, expect, it } from "vitest";
import { buildSite, extractJsonLd, groupItems, readCsv, readRows, scoreCatalog, templateCsv, validateCatalog } from "../src/index.js";
import { examples } from "./helpers.js";

describe("reading and scoring", () => {
  it("reads the grocery sample completely", () => {
    const cat = examples("grocery.csv");
    expect(cat.items).toHaveLength(8);
    const atta = cat.items[0];
    expect(atta).toMatchObject({
      id: "DK-ATTA-5", title: "Sharbati Whole Wheat Chakki Atta 5 kg", price: { amount: 29900, currency: "INR" },
      mrp: { amount: 34000, currency: "INR" }, hsnCode: "11010000", gstRate: 0, countryOfOrigin: "IN",
      netQuantity: { value: 5, unit: "kg" }, fssaiLicense: "10019022000123", vegStatus: "veg", isFood: true,
      allIndia: true, codAvailable: true, availability: "in_stock", returnType: "none",
    });
    expect(atta.manufacturer?.name).toBe("Demo Foods Pvt Ltd");
    expect(cat.items[2].availability).toBe("limited_stock");
    expect(cat.items[5].availability).toBe("out_of_stock");
    expect(cat.items[4].serviceablePincodes).toEqual(["560001-560103", "400001-400104"]);
  });

  it("gives a well-filled catalog a high score", () => {
    const res = scoreCatalog(examples("grocery.csv"), { name: "Desi Kitchen" });
    expect(res.score).toBeGreaterThanOrEqual(85);
    expect(res.grade).toBe("A");
    expect(res.issues.filter((i) => i.severity === "error")).toHaveLength(0);
  });

  it("finds real problems in a messy marketplace export", () => {
    const cat = examples("messy-marketplace-export.csv");
    const res = scoreCatalog(cat);
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain("price_above_mrp");
    expect(codes).toContain("invalid_gtin");
    expect(codes).toContain("unusual_gst_rate");
    expect(codes).toContain("missing_image");
    expect(res.score).toBeLessThan(60);
    const above = res.issues.find((i) => i.code === "price_above_mrp")!;
    expect(above.rows).toEqual([2]);
  });

  it("groups apparel variants into one product", () => {
    const cat = examples("apparel.csv");
    const groups = groupItems(cat.items);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(8);
    expect(groups[0].title).toBe("Hand Block Print Cotton Kurta");
  });

  it("finds the header row below title rows (marketplace templates)", () => {
    const cat = readRows([
      ["Catalog upload template v3"],
      ["Fill all mandatory fields"],
      ["SKU", "Product Name", "MRP", "Selling Price"],
      ["A1", "Steel Tiffin Box", "499", "399"],
    ]);
    expect(cat.items).toHaveLength(1);
    expect(cat.items[0]).toMatchObject({ id: "A1", title: "Steel Tiffin Box", price: { amount: 39900 } });
  });

  it("reports a missing header clearly", () => {
    const cat = readCsv("foo,bar\n1,2\n");
    expect(validateCatalog(cat)[0].code).toBe("no_header");
  });

  it("template round-trips through the reader", () => {
    const cat = readCsv(templateCsv());
    expect(cat.items).toHaveLength(1);
    expect(Object.values(cat.columnMap).filter((v) => v === null)).toHaveLength(0);
  });
});

describe("static site", () => {
  it("builds pages, feeds, llms.txt and JSON-LD", () => {
    const files = buildSite(examples("grocery.csv"), {
      store: { name: "Desi Kitchen" }, baseUrl: "https://desikitchen.example", mcpEndpoint: "https://openhaat.dev/ucp/mcp?feed=x",
    });
    for (const f of ["index.html", "llms.txt", "robots.txt", "sitemap.xml", "feeds/acp-products.json", "feeds/ucp-products.json", "feeds/openhaat-india.json", ".well-known/ucp", "p/dk-atta-5.html"]) {
      expect(files.has(f), f).toBe(true);
    }
    const ld = extractJsonLd(files.get("p/dk-atta-5.html")!) as any[];
    expect(ld[0]["@type"]).toBe("Product");
    expect(ld[0].offers.price).toBe("299.00");
    expect(ld[0].offers.priceSpecification[0].price).toBe("340.00");
    expect(files.get("llms.txt")).toContain("https://desikitchen.example/feeds/ucp-products.json");
    expect(files.get("sitemap.xml")).toContain("https://desikitchen.example/p/dk-atta-5.html");
  });

  it("escapes HTML in product data", () => {
    const cat = readCsv('SKU,Product Name,Price\nX1,"<script>alert(1)</script> Mug",199\n');
    const files = buildSite(cat, { store: { name: "T" } });
    expect(files.get("p/x1.html")).not.toContain("<script>alert(1)</script>");
  });
});

describe("food detection", () => {
  it("does not treat cosmetics as food", () => {
    const cat = readCsv("SKU,Product Name,Category,Price\nA,Herbal Hair Oil 200ml,Beauty,249\nB,Mustard Oil 1 L,Grocery,199\n");
    expect(cat.items.map((i) => i.isFood)).toEqual([false, true]);
  });
});
