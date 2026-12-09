import { describe, expect, it } from "vitest";
import { blockedAgents, buildSite, checkStoreUrl, type Fetcher } from "../src/index.js";
import { examples } from "./helpers.js";

function siteFetcher(origin: string, files: Map<string, string>, extra: Record<string, string> = {}): Fetcher {
  return async (url) => {
    const path = new URL(url).pathname.replace(/^\//, "") || "index.html";
    const text = extra[path] ?? files.get(path);
    return text === undefined ? { status: 404, url, text: "Not found" } : { status: 200, url, text };
  };
}

describe("robots.txt parsing", () => {
  it("detects AI agents blocked from the whole site", () => {
    const robots = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nUser-agent: PerplexityBot\nDisallow: /\n\nUser-agent: *\nDisallow: /cart\n";
    expect(blockedAgents(robots)).toEqual(["GPTBot", "ClaudeBot", "PerplexityBot"]);
    expect(blockedAgents("User-agent: *\nDisallow: /\n").length).toBeGreaterThan(5);
    expect(blockedAgents("User-agent: *\nAllow: /\n")).toEqual([]);
  });
});

describe("store checker", () => {
  it("scores an OpenHaat-generated site highly", async () => {
    const origin = "https://desikitchen.example";
    const files = buildSite(examples("grocery.csv"), { store: { name: "Desi Kitchen" }, baseUrl: origin, mcpEndpoint: "https://openhaat.dev/ucp/mcp" });
    const res = await checkStoreUrl(origin, siteFetcher(origin, files));
    expect(res.reachable).toBe(true);
    expect(res.productPage).toMatch(/\/p\/.+\.html$/);
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("pass");
    expect(res.checks.find((c) => c.key === "ucp")?.status).toBe("pass");
    expect(res.score).toBeGreaterThanOrEqual(90);
  });

  it("flags a bare store", async () => {
    const res = await checkStoreUrl("bare.example", async (url) =>
      url.endsWith("/") || url === "https://bare.example"
        ? { status: 200, url, text: "<html><body>Hello <a href='/products/mug'>Mug</a></body></html>" }
        : url.endsWith("robots.txt")
          ? { status: 200, url, text: "User-agent: GPTBot\nDisallow: /\n" }
          : url.endsWith("/products/mug")
            ? { status: 200, url, text: "<html>Mug</html>" }
            : { status: 404, url, text: "" });
    expect(res.score).toBeLessThan(40);
    expect(res.checks.find((c) => c.key === "robots")?.status).toBe("warn");
    expect(res.checks.find((c) => c.key === "product_data")?.status).toBe("fail");
  });

  it("handles an unreachable store", async () => {
    const res = await checkStoreUrl("https://down.example", async () => {
      throw new Error("ECONNREFUSED");
    });
    expect(res.reachable).toBe(false);
    expect(res.score).toBe(0);
  });
});
