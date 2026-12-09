import { describe, expect, it } from "vitest";
import {
  detectColumns, isValidGtin, parseAvailability, parseCountry, parseDigits, parseMoney, parsePercent,
  parsePincodes, parseQuantity, parseVeg, unitPricing,
} from "../src/index.js";

describe("parsers", () => {
  it("parses Indian money formats into paise", () => {
    expect(parseMoney("₹1,299.00")).toEqual({ amount: 129900, currency: "INR" });
    expect(parseMoney("Rs. 180/-")).toEqual({ amount: 18000, currency: "INR" });
    expect(parseMoney("1,29,900")).toEqual({ amount: 12990000, currency: "INR" });
    expect(parseMoney(299)).toEqual({ amount: 29900, currency: "INR" });
    expect(parseMoney("NA")).toBeUndefined();
    expect(parseMoney("free?")).toBeUndefined();
  });

  it("parses GST percentages", () => {
    expect(parsePercent("18%")).toBe(18);
    expect(parsePercent(0.18)).toBe(18);
    expect(parsePercent("GST 5%")).toBe(5);
    expect(parsePercent("0")).toBe(0);
  });

  it("parses net quantity with units", () => {
    expect(parseQuantity("500 g")).toEqual({ value: 500, unit: "g" });
    expect(parseQuantity("1kg")).toEqual({ value: 1, unit: "kg" });
    expect(parseQuantity("1.5 Ltr")).toEqual({ value: 1.5, unit: "l" });
    expect(parseQuantity("250ml")).toEqual({ value: 250, unit: "ml" });
    expect(parseQuantity("6 pcs")).toEqual({ value: 6, unit: "pc" });
    expect(parseQuantity("200", "gms")).toEqual({ value: 200, unit: "g" });
    expect(parseQuantity("Pack of 2")).toEqual({ value: 2, unit: "pc" });
    expect(parseQuantity("3 x 75g")).toEqual({ value: 225, unit: "g" });
  });

  it("recovers barcodes Excel turned into scientific notation, keeps digits", () => {
    expect(parseDigits("8.90123E+12")).toBe("8901230000000");
    expect(parseDigits(8901234567890)).toBe("8901234567890");
    expect(parseDigits("0071 3600")).toBe("00713600");
    expect(parseDigits("abc")).toBeUndefined();
  });

  it("validates GTIN check digits", () => {
    expect(isValidGtin("4006381333931")).toBe(true);
    expect(isValidGtin("4006381333932")).toBe(false);
    expect(isValidGtin("96385074")).toBe(true);
    expect(isValidGtin("036000291452")).toBe(true);
    expect(isValidGtin("123")).toBe(false);
  });

  it("parses countries, veg marks, availability and pincodes", () => {
    expect(parseCountry("Made in India")).toBe("IN");
    expect(parseCountry("china")).toBe("CN");
    expect(parseVeg("Non-Veg")).toBe("non_veg");
    expect(parseVeg("Vegetarian")).toBe("veg");
    expect(parseAvailability("Out of Stock")).toBe("out_of_stock");
    expect(parseAvailability("in stock")).toBe("in_stock");
    expect(parsePincodes("560001, 560002-560099; 400001 to 400010")).toEqual({
      pincodes: ["560001", "560002-560099", "400001-400010"], allIndia: false, invalid: [],
    });
    expect(parsePincodes("Pan India").allIndia).toBe(true);
    expect(parsePincodes("56001").invalid).toEqual(["56001"]);
  });

  it("computes unit sale price per kg / l / pc", () => {
    expect(unitPricing({ amount: 29900, currency: "INR" }, { value: 5, unit: "kg" })?.amount).toBe(5980);
    expect(unitPricing({ amount: 14500, currency: "INR" }, { value: 250, unit: "g" })?.amount).toBe(58000);
    expect(unitPricing({ amount: 42500, currency: "INR" }, { value: 500, unit: "ml" })?.amount).toBe(85000);
    expect(unitPricing({ amount: 60000, currency: "INR" }, { value: 6, unit: "pc" })?.amount).toBe(10000);
  });
});

describe("column detection", () => {
  it("maps common Indian seller sheet headers", () => {
    const map = detectColumns([
      "Product ID", "Item Name", "MRP (Rs.)", "Selling Price (₹)", "EAN/UPC", "HSN", "GST Rate (%)", "Net Wt",
      "Country of Origin", "Main Image URL", "Other Image URL 1", "Inventory", "FSSAI Lic No", "Veg/Non-Veg", "Mystery",
    ]);
    expect(map).toMatchObject({
      "Product ID": "id", "Item Name": "title", "MRP (Rs.)": "mrp", "Selling Price (₹)": "price", "EAN/UPC": "gtin",
      HSN: "hsnCode", "GST Rate (%)": "gstRate", "Net Wt": "netQuantity", "Country of Origin": "countryOfOrigin",
      "Main Image URL": "image", "Other Image URL 1": "image", Inventory: "stockQuantity", "FSSAI Lic No": "fssaiLicense",
      "Veg/Non-Veg": "vegStatus", Mystery: null,
    });
  });
});
