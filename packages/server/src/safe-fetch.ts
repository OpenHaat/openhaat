/**
 * Server-side fetch that refuses to reach private networks (SSRF protection).
 * The IP check runs inside the socket `lookup`, so DNS rebinding cannot bypass it.
 */
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { Fetcher, FetchResult } from "@openhaat/core";

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2001:db8::", 32]] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blocked.check(ip, "ipv4");
  if (v === 6) {
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return blocked.check(mapped[1], "ipv4");
    return blocked.check(ip, "ipv6");
  }
  return true;
}

const safeLookup: typeof dnsLookup = ((hostname: string, options: any, callback: any) => {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: any) => {
    if (err) return callback(err);
    const list = (Array.isArray(addresses) ? addresses : [{ address: addresses, family: options.family ?? 4 }]) as { address: string; family: number }[];
    const bad = list.find((a) => isBlockedIp(a.address));
    if (bad || !list.length) return callback(Object.assign(new Error(`Blocked address for ${hostname}`), { code: "EBLOCKED" }));
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}) as any;

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  /** Allow plain http (default true for store checks). */
  allowHttp?: boolean;
}

export function safeFetcher(opts: SafeFetchOptions = {}): Fetcher {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? 3_000_000;
  const maxRedirects = opts.maxRedirects ?? 4;
  const ua = opts.userAgent ?? "OpenHaatChecker/0.1 (+https://github.com/openhaat/openhaat)";
  const allowHttp = opts.allowHttp ?? true;

  const once = (url: URL): Promise<{ status: number; location?: string; contentType?: string; text: string }> =>
    new Promise((resolve, reject) => {
      if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) return reject(new Error("Only http(s) URLs are allowed."));
      if (url.username || url.password) return reject(new Error("URLs with credentials are not allowed."));
      if (isIP(url.hostname.replace(/^\[|\]$/g, "")) && isBlockedIp(url.hostname.replace(/^\[|\]$/g, ""))) return reject(new Error("Blocked address."));
      const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
      if (![80, 443, 8080, 8443].includes(port)) return reject(new Error("Port not allowed."));
      const mod = url.protocol === "https:" ? https : http;
      const req = mod.request(url, { method: "GET", lookup: safeLookup, headers: { "user-agent": ua, accept: "text/html,application/json,text/plain,application/xml,*/*;q=0.8" }, timeout: timeoutMs }, (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, location: res.headers.location, text: "" });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (d: Buffer) => {
          size += d.length;
          if (size > maxBytes) {
            res.destroy();
            resolve({ status, contentType: res.headers["content-type"], text: Buffer.concat(chunks).toString("utf8") });
            return;
          }
          chunks.push(d);
        });
        res.on("end", () => resolve({ status, contentType: res.headers["content-type"], text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      });
      req.on("timeout", () => req.destroy(new Error("Timed out")));
      req.on("error", reject);
      req.end();
    });

  return async (input: string): Promise<FetchResult> => {
    let url = new URL(input);
    for (let i = 0; i <= maxRedirects; i++) {
      const r = await once(url);
      if (r.location) {
        url = new URL(r.location, url);
        continue;
      }
      return { status: r.status, url: url.toString(), contentType: r.contentType, text: r.text };
    }
    throw new Error("Too many redirects.");
  };
}
