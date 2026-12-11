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
import type { StoreCheckResult } from "@openhaat/core";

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
