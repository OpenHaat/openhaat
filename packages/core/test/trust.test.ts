import { describe, expect, it } from "vitest";
import { checkStoreTrust, isGstinChecksumValid, lookalikeOf, registrableDomain, type Fetcher } from "../src/index.js";

describe("trust helpers", () => {
  it("validates GSTIN check digits", () => {
    expect(isGstinChecksumValid("27AAPFU0939F1ZV")).toBe(true);
    expect(isGstinChecksumValid("27AAPFU0939F1ZX")).toBe(false);
    expect(isGstinChecksumValid("27AAPFU0939F1Z")).toBe(false);
  });
  it("finds the registrable domain", () => {
    expect(registrableDomain("shop.mamaearth.in")).toBe("mamaearth.in");
    expect(registrableDomain("www.store.co.in")).toBe("store.co.in");
  });
  it("spots lookalike domains of known brands, but not the brands themselves", () => {
    expect(lookalikeOf("mamaearth-sale.shop")).toBe("mamaearth.in");
    expect(lookalikeOf("www.mamaearth.in")).toBeUndefined();
    expect(lookalikeOf("boatshop.in")).toBeUndefined(); // short brand names are skipped
    expect(lookalikeOf("mybakery.in")).toBeUndefined();
  });
});

const page = (body: string) => `<html><body>${body}</body></html>`;
function site(pages: Record<string, string>, rdapDate?: string): Fetcher {
  return async (url) => {
    if (url.startsWith("https://rdap.org/")) return rdapDate ? { status: 200, url, text: JSON.stringify({ events: [{ eventAction: "registration", eventDate: `${rdapDate}T00:00:00Z` }] }) } : { status: 404, url, text: "" };
    const p = new URL(url).pathname;
    return pages[p] !== undefined ? { status: 200, url, text: pages[p] } : { status: 404, url, text: "" };
  };
}

describe("checkStoreTrust", () => {
  it("finds the signals an established store publishes", async () => {
    const fetcher = site({
      "/": page(`<a href="/pages/contact">Contact</a><a href="/pages/refund-policy">Refunds</a><a href="/pages/shipping-policy">Shipping</a><a href="/pages/privacy-policy">Privacy</a><a href="/pages/terms">Terms</a>
        © Desi Kitchen Foods Private Limited · GSTIN 27AAPFU0939F1ZV`),
      "/pages/contact": page(`care@desikitchen.in · +91 98765 43210 · 12, MG Road, Pune, Maharashtra 411001, India. Grievance Officer: A. Rao, grievance@desikitchen.in`),
      "/pages/refund-policy": page("Returns within 7 days"), "/pages/shipping-policy": page("Shipping"), "/pages/privacy-policy": page("Privacy"), "/pages/terms": page("Terms"),
    }, "2018-03-01");
    const r = await checkStoreTrust("desikitchen.in", fetcher, { now: new Date("2026-12-11T00:00:00Z") });
    const s = Object.fromEntries(r.signals.map((x) => [x.key, x.status]));
    expect(s).toMatchObject({ domain_age: "pass", https: "pass", policies: "pass", contact: "pass", address: "pass", identity: "pass", grievance: "pass" });
    expect(r.level).toBe("strong");
    expect(r.domainCreated).toBe("2018-03-01");
  });

  it("flags gaps on a new store with no seller details, and a lookalike name", async () => {
    const fetcher = site({ "/": page(`Mega sale 90% off! WhatsApp us`) }, "2026-11-20");
    const r = await checkStoreTrust("https://mamaearth-sale.shop", fetcher, { now: new Date("2026-12-11T00:00:00Z") });
    const s = Object.fromEntries(r.signals.map((x) => [x.key, x.status]));
    expect(s.domain_age).toBe("warn");
    expect(s.lookalike).toBe("warn");
    expect(s.identity).toBe("fail");
    expect(r.level).toBe("many-gaps");
  });

  it("reports an invalid GSTIN check digit", async () => {
    const r = await checkStoreTrust("x.in", site({ "/": page("GSTIN: 27AAPFU0939F1ZX") }));
    expect(r.signals.find((x) => x.key === "gstin")?.status).toBe("warn");
  });
});
