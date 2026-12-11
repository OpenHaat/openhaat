/**
 * Saves store checks to Cloudflare D1 so OpenHaat builds a dataset over time.
 *
 * What is saved: the store's address, platform, score, grade and the pass/warn/fail result of each check.
 * Nothing about the person who ran the check is saved (no IP address, no cookies, no account).
 *
 * Duplicates are avoided in two ways:
 *   stores        one row per store (host without "www."), updated with the latest result
 *   store_scores  at most one row per store per day (IST), for score history
 */
import type { StoreCheckResult, TrustCheckResult } from "@openhaat/core";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS stores (
    host TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    platform TEXT,
    score INTEGER NOT NULL,
    grade TEXT NOT NULL,
    product_page TEXT,
    checks TEXT NOT NULL,
    first_checked TEXT NOT NULL,
    last_checked TEXT NOT NULL,
    check_count INTEGER NOT NULL DEFAULT 1,
    last_source TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS store_scores (
    host TEXT NOT NULL,
    day TEXT NOT NULL,
    score INTEGER NOT NULL,
    grade TEXT NOT NULL,
    checks TEXT NOT NULL,
    PRIMARY KEY (host, day)
  )`,
  `CREATE INDEX IF NOT EXISTS stores_score ON stores (score)`,
  `CREATE TABLE IF NOT EXISTS store_trust (
    host TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    platform TEXT,
    domain_created TEXT,
    level TEXT NOT NULL,
    present INTEGER NOT NULL,
    applicable INTEGER NOT NULL,
    signals TEXT NOT NULL,
    first_checked TEXT NOT NULL,
    last_checked TEXT NOT NULL,
    check_count INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS store_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host TEXT NOT NULL,
    url TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT,
    contact TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS store_reports_host ON store_reports (host)`,
];

let schemaReady: Promise<unknown> | undefined;
const ensureSchema = (db: D1Database) => (schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((e) => {
  schemaReady = undefined;
  throw e;
}));

/** "https://www.Shop.in/products/x" -> "shop.in". Returns undefined for IPs, localhost and other non-store hosts. */
export function storeHost(url: string): string | undefined {
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || host.endsWith(".local") || host.endsWith("localhost")) return undefined;
  return host;
}

/** Day in India time, e.g. "2026-12-11". */
const istDay = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

export async function saveCheck(db: D1Database, r: StoreCheckResult, source: "web" | "mcp"): Promise<void> {
  if (!r.reachable) return; // typos and blocked sites would only add noise
  const host = storeHost(r.url);
  if (!host) return;
  await ensureSchema(db);
  const checks = JSON.stringify(Object.fromEntries(r.checks.map((c) => [c.key, c.status])));
  const now = r.checkedAt || new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO stores (host, url, platform, score, grade, product_page, checks, first_checked, last_checked, check_count, last_source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, 1, ?9)
         ON CONFLICT (host) DO UPDATE SET
           url = excluded.url, platform = excluded.platform, score = excluded.score, grade = excluded.grade,
           product_page = excluded.product_page, checks = excluded.checks, last_checked = excluded.last_checked,
           check_count = stores.check_count + 1, last_source = excluded.last_source`,
      )
      .bind(host, r.url, r.platform ?? null, r.score, r.grade, r.productPage ?? null, checks, now, source),
    db
      .prepare(
        `INSERT INTO store_scores (host, day, score, grade, checks) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (host, day) DO UPDATE SET score = excluded.score, grade = excluded.grade, checks = excluded.checks`,
      )
      .bind(host, istDay(now), r.score, r.grade, checks),
  ]);
}

export async function saveTrust(db: D1Database, r: TrustCheckResult): Promise<void> {
  if (!r.reachable) return;
  const host = storeHost(r.host);
  if (!host) return;
  await ensureSchema(db);
  const signals = JSON.stringify(Object.fromEntries(r.signals.map((s) => [s.key, s.status])));
  await db
    .prepare(
      `INSERT INTO store_trust (host, url, platform, domain_created, level, present, applicable, signals, first_checked, last_checked, check_count)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, 1)
       ON CONFLICT (host) DO UPDATE SET
         url = excluded.url, platform = excluded.platform, domain_created = excluded.domain_created, level = excluded.level,
         present = excluded.present, applicable = excluded.applicable, signals = excluded.signals,
         last_checked = excluded.last_checked, check_count = store_trust.check_count + 1`,
    )
    .bind(host, r.url, r.platform ?? null, r.domainCreated ?? null, r.level, r.present, r.applicable, signals, r.checkedAt)
    .run();
}

export const REPORT_REASONS = {
  not_delivered: "Paid but the order never arrived",
  fake_product: "Fake, counterfeit or very different product",
  no_refund: "Refund or return refused",
  payment_scam: "Phishing, payment or UPI scam",
  impersonation: "Pretends to be another brand",
  misleading: "Misleading prices or offers",
  other: "Something else",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export interface StoreReport {
  url: string;
  reason: string;
  details?: string;
  contact?: string;
}

/** Validates and saves a user report. Reports are private: they are reviewed, never published as-is. */
export async function saveReport(db: D1Database, input: StoreReport): Promise<{ ok: true } | { ok: false; error: string }> {
  const host = storeHost(String(input.url ?? ""));
  if (!host) return { ok: false, error: "Enter the store's website address, e.g. mystore.in." };
  if (!(input.reason in REPORT_REASONS)) return { ok: false, error: "Choose what happened." };
  const details = String(input.details ?? "").trim().slice(0, 2000);
  const contact = String(input.contact ?? "").trim().slice(0, 200);
  if (input.reason === "other" && details.length < 10) return { ok: false, error: "Please describe what happened." };
  await ensureSchema(db);
  await db
    .prepare(`INSERT INTO store_reports (host, url, reason, details, contact, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
    .bind(host, String(input.url).slice(0, 500), input.reason, details || null, contact || null, new Date().toISOString())
    .run();
  return { ok: true };
}
