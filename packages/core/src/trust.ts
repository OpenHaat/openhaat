/**
 * Store trust signals: facts a shopper, an AI agent or a payment partner can verify about an online store.
 *
 * This deliberately reports evidence, never a verdict. A missing signal is a reason to look closer (or, for a
 * real merchant, something to fix), not proof that a store is fake.
 */
import { KNOWN_BRAND_DOMAINS } from "./brands.js";
import { detectPlatform, type CheckStatus, type Fetcher, type FetchResult } from "./check.js";

export interface TrustSignal {
  key: string;
  label: string;
  status: CheckStatus; // pass = present, warn = worth a closer look, fail = missing, info = could not tell
  detail: string;
  fix?: string;
}

export interface TrustCheckResult {
  url: string;
  host: string;
  checkedAt: string;
  reachable: boolean;
  platform?: string;
  /** e.g. "2019-04-11" when the domain registry reports it. */
  domainCreated?: string;
  domainAgeDays?: number;
  /** Signals present / signals that could be judged. */
  present: number;
  applicable: number;
  /** A summary of the evidence, not a judgement of the business. */
  level: "strong" | "some-gaps" | "many-gaps" | "unknown";
  signals: TrustSignal[];
}

// ---------- helpers ----------

const SECOND_LEVEL = /\.(co|org|net|firm|gen|ind|gov|ac|edu|res)\.in$|\.co\.uk$|\.com\.au$/i;

/** "shop.mamaearth.in" -> "mamaearth.in"; "x.co.in" stays "x.co.in". */
export function registrableDomain(host: string): string {
  const h = host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const parts = h.split(".");
  const keep = SECOND_LEVEL.test(h) ? 3 : 2;
  return parts.slice(-keep).join(".");
}

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Checks a GSTIN's format and its check digit (the 15th character). */
export function isGstinChecksumValid(gstin: string): boolean {
  const g = gstin.toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === g[14];
}

/**
 * Returns the known brand a domain imitates, if any: it contains a brand's name but is not that brand's site.
 * "mamaearth-sale.shop" -> "mamaearth.in".
 */
export function lookalikeOf(host: string, brands: readonly string[] = KNOWN_BRAND_DOMAINS): string | undefined {
  const reg = registrableDomain(host);
  const label = reg.split(".")[0].replace(/-/g, "");
  for (const b of brands) {
    const breg = registrableDomain(b);
    if (breg === reg) return undefined; // it is a known brand itself
  }
  for (const b of brands) {
    const name = registrableDomain(b).split(".")[0].replace(/-/g, "");
    if (name.length < 6) continue; // short names ("plum", "boat") match too many real words
    if (label !== name && label.includes(name)) return b;
  }
  return undefined;
}

const toText = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

async function safe(fetcher: Fetcher, url: string): Promise<FetchResult | undefined> {
  try {
    return await fetcher(url);
  } catch {
    return undefined;
  }
}

const POLICY_LINK = /(contact|about|terms|privacy|refund|return|shipping|delivery|cancell|polic|grievance|legal|disclaimer)/i;

async function domainCreated(fetcher: Fetcher, reg: string): Promise<string | undefined> {
  const r = await safe(fetcher, `https://rdap.org/domain/${reg}`);
  if (!r || r.status !== 200) return undefined;
  try {
    const data = JSON.parse(r.text) as { events?: { eventAction?: string; eventDate?: string }[] };
    const ev = data.events?.find((e) => e.eventAction === "registration");
    return ev?.eventDate?.slice(0, 10);
  } catch {
    return undefined;
  }
}

/** Share of discounted Shopify variants that are 70%+ off their compare-at price. */
async function shopifyDiscounts(fetcher: Fetcher, origin: string): Promise<{ checked: number; deep: number } | undefined> {
  const r = await safe(fetcher, `${origin}/products.json?limit=50`);
  if (!r || r.status !== 200) return undefined;
  try {
    const data = JSON.parse(r.text) as { products?: { variants?: { price?: string; compare_at_price?: string | null }[] }[] };
    let checked = 0;
    let deep = 0;
    for (const p of data.products ?? []) {
      const v = p.variants?.[0];
      const price = Number(v?.price);
      const mrp = Number(v?.compare_at_price);
      if (!price || !mrp || mrp <= price) continue;
      checked++;
      if (1 - price / mrp >= 0.7) deep++;
    }
    return { checked, deep };
  } catch {
    return undefined;
  }
}

// ---------- main ----------

export async function checkStoreTrust(
  inputUrl: string,
  fetcher: Fetcher,
  opts: { now?: Date; brands?: readonly string[] } = {},
): Promise<TrustCheckResult> {
  let url = inputUrl.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  const start = new URL(url);
  const now = opts.now ?? new Date();
  const base: TrustCheckResult = {
    url, host: start.hostname.replace(/^www\./, ""), checkedAt: now.toISOString(), reachable: false,
    present: 0, applicable: 0, level: "unknown", signals: [],
  };

  const home = await safe(fetcher, `${start.origin}/`);
  if (!home || home.status !== 200) {
    base.signals.push({ key: "reachable", label: "Store reachable", status: "info", detail: home ? `The homepage returned HTTP ${home.status}.` : "Could not load the homepage." });
    return base;
  }
  const finalUrl = new URL(home.url || start.origin);
  const origin = finalUrl.origin;
  const host = finalUrl.hostname.replace(/^www\./, "");
  const reg = registrableDomain(host);
  const platform = detectPlatform(home.text);
  const signals: TrustSignal[] = [];

  // Gather text from the homepage and up to 5 policy/contact pages.
  const links = new Set<string>();
  for (const m of home.text.matchAll(/href=["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, "&"), finalUrl);
      if (u.hostname.replace(/^www\./, "") === host && POLICY_LINK.test(u.pathname)) links.add(u.origin + u.pathname);
    } catch {
      /* ignore bad links */
    }
  }
  if (platform === "Shopify") {
    for (const p of ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"]) links.add(`${origin}/policies/${p}`);
  }
  const pages = [...links].slice(0, 8);
  const fetched = await Promise.all(pages.map((p) => safe(fetcher, p)));
  const okPages = pages.filter((_, i) => fetched[i]?.status === 200);
  const text = [home.text, ...fetched.filter((r) => r?.status === 200).map((r) => r!.text)].map(toText).join(" ");
  const allPaths = [...links].join(" ") + " " + okPages.join(" ");

  // 1. Domain age
  const created = await domainCreated(fetcher, reg);
  let ageDays: number | undefined;
  if (created) {
    ageDays = Math.floor((now.getTime() - new Date(created).getTime()) / 86_400_000);
    const years = (ageDays / 365).toFixed(1);
    signals.push(
      ageDays >= 365
        ? { key: "domain_age", label: "Domain age", status: "pass", detail: `${reg} was registered on ${created} (${years} years ago).` }
        : { key: "domain_age", label: "Domain age", status: "warn", detail: `${reg} was registered on ${created}, only ${ageDays} days ago. New domains deserve a closer look.`, fix: "Nothing to fix if you are a new business: other signals (seller details, policies) build trust." },
    );
  } else {
    signals.push({ key: "domain_age", label: "Domain age", status: "info", detail: `The domain registry did not report when ${reg} was registered.` });
  }

  // 2. HTTPS
  signals.push(finalUrl.protocol === "https:"
    ? { key: "https", label: "Secure connection (HTTPS)", status: "pass", detail: "The store uses HTTPS." }
    : { key: "https", label: "Secure connection (HTTPS)", status: "fail", detail: "The store does not use HTTPS.", fix: "Enable HTTPS before taking payments." });

  // 3. Policies
  const has = (re: RegExp) => re.test(allPaths) || re.test(text);
  const policyFound = {
    "returns/refunds": has(/refund|return/i),
    shipping: /shipping|delivery/i.test(allPaths) || /shipping policy|delivery policy/i.test(text),
    privacy: /privacy/i.test(allPaths) || /privacy policy/i.test(text),
    terms: /terms/i.test(allPaths) || /terms (of service|and conditions|& conditions)/i.test(text),
  };
  const missingPolicies = Object.entries(policyFound).filter(([, v]) => !v).map(([k]) => k);
  signals.push(missingPolicies.length === 0
    ? { key: "policies", label: "Store policies", status: "pass", detail: "Return/refund, shipping, privacy and terms pages were found." }
    : { key: "policies", label: "Store policies", status: policyFound["returns/refunds"] && policyFound.privacy ? "warn" : "fail", detail: `Missing or not linked: ${missingPolicies.join(", ")}.`, fix: "Publish and link return/refund, shipping, privacy and terms pages from every page footer." });

  // 4. Contact details
  const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text);
  const phone = /(\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|\b1800[\s-]?\d{3}[\s-]?\d{4}\b|\b0\d{2,4}[\s-]?\d{6,8}\b/.test(text);
  signals.push(email && phone
    ? { key: "contact", label: "Contact details", status: "pass", detail: "An email address and a phone number are published." }
    : { key: "contact", label: "Contact details", status: email || phone ? "warn" : "fail", detail: email ? "An email address is published, but no phone number was found." : phone ? "A phone number is published, but no email address was found." : "No email address or phone number was found.", fix: "Publish a customer care email and phone number on a Contact page." });

  // 5. Address
  const address = /\b[1-9]\d{2}\s?\d{3}\b/.test(text) && /(road|rd\.|street|nagar|sector|floor|building|lane|marg|colony|phase|plot|area|city|district|india)/i.test(text);
  signals.push(address
    ? { key: "address", label: "Business address", status: "pass", detail: "A postal address with a PIN code appears on the site." }
    : { key: "address", label: "Business address", status: "fail", detail: "No postal address with a PIN code was found.", fix: "Show your registered business address, with PIN code, on the Contact or About page." });

  // 6. Legal identity and GSTIN
  const entity = /\b(private limited|pvt\.? ?ltd\.?|llp|limited|\bopc\b|proprietorship)\b/i.test(text);
  const gstins = [...new Set((text.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g) ?? []))];
  const validGstin = gstins.find(isGstinChecksumValid);
  signals.push(entity || validGstin
    ? { key: "identity", label: "Registered business identity", status: "pass", detail: [entity ? "A registered company name is shown" : "", validGstin ? `GSTIN ${validGstin} is shown and its check digit is valid` : ""].filter(Boolean).join("; ") + "." }
    : { key: "identity", label: "Registered business identity", status: "fail", detail: "No registered company name (Pvt Ltd, LLP and so on) or GSTIN was found.", fix: "Show your legal business name and GSTIN in the footer or on the About page." });
  if (gstins.length && !validGstin) {
    signals.push({ key: "gstin", label: "GSTIN check digit", status: "warn", detail: `A GSTIN-like number (${gstins[0]}) is shown, but its check digit is not valid.`, fix: "Copy the GSTIN exactly from your GST registration certificate." });
  }

  // 7. Grievance officer (expected of e-commerce entities in India)
  signals.push(/grievance/i.test(text)
    ? { key: "grievance", label: "Grievance officer", status: "pass", detail: "Grievance officer or grievance redressal details are published." }
    : { key: "grievance", label: "Grievance officer", status: "fail", detail: "No grievance officer details were found.", fix: "Publish a grievance officer's name and contact details, as Indian e-commerce rules expect." });

  // 8. Pricing (Shopify stores, where compare-at prices are public)
  if (platform === "Shopify") {
    const d = await shopifyDiscounts(fetcher, origin);
    if (d && d.checked >= 5) {
      const share = d.deep / d.checked;
      signals.push(share >= 0.5
        ? { key: "pricing", label: "Discount levels", status: "warn", detail: `${d.deep} of ${d.checked} discounted products are 70% or more off their listed price. Very deep discounts across a store are common on fake stores.` }
        : { key: "pricing", label: "Discount levels", status: "pass", detail: `${d.deep} of ${d.checked} discounted products are 70% or more off their listed price.` });
    }
  }

  // 9. Lookalike domain
  const like = lookalikeOf(host, opts.brands);
  if (like) {
    signals.push({ key: "lookalike", label: "Lookalike domain", status: "warn", detail: `This domain contains the name of a known brand whose official site is ${like}. Check that the store is really operated by that brand.` });
  }

  const judged = signals.filter((s) => s.status !== "info");
  const present = judged.filter((s) => s.status === "pass").length;
  const share = judged.length ? present / judged.length : 0;
  return {
    url, host, checkedAt: now.toISOString(), reachable: true, platform, domainCreated: created, domainAgeDays: ageDays,
    present, applicable: judged.length,
    level: !judged.length ? "unknown" : share >= 0.8 && !like ? "strong" : share >= 0.5 ? "some-gaps" : "many-gaps",
    signals,
  };
}
