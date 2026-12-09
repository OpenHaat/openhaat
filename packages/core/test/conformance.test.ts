/**
 * Conformance: every export is validated against the official ACP (2026-04-17) and
 * UCP (2026-08-25) JSON Schemas vendored in test/fixtures/schemas, and the OpenHaat India extension.
 */
import { describe, it } from "vitest";
import { getProduct, indiaExtension, lookupCatalog, searchCatalog, toAcpProducts, toUcpProducts, ucpProfile } from "../src/index.js";
import { ACP, examples, expectValid, INDIA, makeAjv, UCP } from "./helpers.js";

const ajv = makeAjv();
const store = { name: "Desi Kitchen", returnPolicyUrl: "https://desikitchen.example/returns", gstin: "23ABCDE1234F1Z5" };
const productUrl = (i: { id: string }) => `https://desikitchen.example/p/${i.id.toLowerCase()}.html`;
const samples = ["grocery.csv", "apparel.csv", "messy-marketplace-export.csv"];

describe("ACP product feed 2026-04-17", () => {
  for (const s of samples) {
    it(`${s} validates as UpsertProductsRequest`, () => {
      expectValid(ajv, `${ACP}#/$defs/UpsertProductsRequest`, toAcpProducts(examples(s), { store, productUrl }));
    });
  }
});

describe("UCP 2026-08-25", () => {
  for (const s of samples) {
    it(`${s} products validate against shopping/types/product.json`, () => {
      for (const p of toUcpProducts(examples(s), { store, productUrl })) expectValid(ajv, `${UCP}/shopping/types/product.json`, p);
    });
  }

  it("business profile validates against profile.json", () => {
    expectValid(ajv, `${UCP}/profile.json#/$defs/business_schema`, ucpProfile({ mcpEndpoint: "https://openhaat.dev/ucp/mcp" }));
  });

  const products = toUcpProducts(examples("grocery.csv"), { store, productUrl });

  it("search_catalog response validates", () => {
    const res = searchCatalog(products, { query: "atta", context: { postal_code: "560001" }, filters: { price: { max: 50000 } } });
    if (res.products.length !== 1) throw new Error(`expected 1 result, got ${res.products.length}`);
    expectValid(ajv, `${UCP}/shopping/catalog_search.json#/$defs/search_response`, res);
  });

  it("search filters by pincode serviceability", () => {
    const inBlr = searchCatalog(products, { query: "chai", context: { postal_code: "560034" } });
    const inDelhi = searchCatalog(products, { query: "chai", context: { postal_code: "110001" } });
    if (inBlr.products.length !== 1 || inDelhi.products.length !== 0) throw new Error("pincode filter failed");
  });

  it("lookup_catalog response validates, with not-found message", () => {
    const res = lookupCatalog(products, { ids: ["DK-ATTA-5", "2001234000024", "nope"] });
    if (res.products.length !== 2) throw new Error(`expected 2 products, got ${res.products.length}`);
    expectValid(ajv, `${UCP}/shopping/catalog_lookup.json#/$defs/lookup_response`, res);
  });

  it("get_product response validates", () => {
    expectValid(ajv, `${UCP}/shopping/catalog_lookup.json#/$defs/get_product_response`, getProduct(products, { id: "DK-GHEE-500" }));
  });
});

describe("OpenHaat India extension v0.1", () => {
  for (const s of samples) {
    it(`${s} extension objects validate`, () => {
      for (const item of examples(s).items) expectValid(ajv, INDIA, indiaExtension(item, store));
    });
  }
});
