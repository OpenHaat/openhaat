// Shows what the OpenHaat checker receives for a page, compared with a normal browser.
// Usage: node scripts/debug-page.mjs <url>
const url = process.argv[2];
if (!url) {
  console.error("Usage: node scripts/debug-page.mjs <url>");
  process.exit(1);
}

const agents = {
  "OpenHaat checker": "OpenHaatChecker/0.1 (+https://github.com/openhaat/openhaat)",
  "Chrome browser": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};

for (const [label, ua] of Object.entries(agents)) {
  const res = await fetch(url, { headers: { "user-agent": ua, accept: "text/html,*/*" }, redirect: "follow" });
  const html = await res.text();
  console.log(`\n=== ${label} ===`);
  console.log(`status ${res.status}, final url ${res.url}`);
  console.log(`page size ${(html.length / 1024).toFixed(0)} KB`);
  const tags = [...html.matchAll(/<script[^>]*ld\+json[^>]*>/gi)];
  console.log(`ld+json script tags: ${tags.length}`);
  for (const t of tags) {
    const start = t.index;
    const body = html.slice(start + t[0].length, html.indexOf("</script>", start));
    console.log(`- at ${(start / 1024).toFixed(0)} KB, tag: ${t[0].slice(0, 120)}`);
    console.log(`  begins: ${body.trim().slice(0, 160).replace(/\s+/g, " ")}`);
    try {
      JSON.parse(body);
      console.log("  JSON: valid");
    } catch (e) {
      console.log(`  JSON: broken (${e.message.slice(0, 100)})`);
    }
  }
  const product = html.search(/"@type"\s*:\s*"Product"/);
  console.log(`"@type":"Product" first found at: ${product < 0 ? "not found" : (product / 1024).toFixed(0) + " KB"}`);
}
