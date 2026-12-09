import type { Fetcher } from "@openhaat/core";

const UA = "OpenHaatChecker/0.1 (+https://github.com/openhaat/openhaat)";

/** Fetch with a timeout, a size cap and a polite user agent. */
export function nodeFetcher(timeoutMs = 10_000, maxBytes = 3_000_000): Fetcher {
  return async (url) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,application/json,text/plain,*/*" }, redirect: "follow", signal: ctrl.signal });
      const reader = res.body?.getReader();
      let received = 0;
      const chunks: Uint8Array[] = [];
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > maxBytes) {
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
      }
      const text = new TextDecoder().decode(Buffer.concat(chunks));
      return { status: res.status, url: res.url || url, contentType: res.headers.get("content-type") ?? undefined, text };
    } finally {
      clearTimeout(t);
    }
  };
}
