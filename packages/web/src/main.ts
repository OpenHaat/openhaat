import "./style.css";
import {
  buildSite, readCsv, readRecords, readRows, scoreCatalog, templateCsv,
  type Catalog, type Issue, type ScoreResult, type StoreCheckResult, type TrustCheckResult,
} from "@openhaat/core";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const result = $("#result");
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Where "Need help?" sends people. Set whatsapp to the full number with country code and no "+",
// e.g. "919876543210", to show a WhatsApp button. Leave it empty to show email only.
const CONTACT = { email: "hello@openhaat.dev", whatsapp: "" };

/** A "Need help fixing this?" box. Only the score and the names of failing checks go into the message. */
function helpBox(subject: string, lines: string[], score: number) {
  if (score >= 100) return "";
  const text = [`Hi OpenHaat team,`, ``, ...lines, ``, `Could you help us fix this?`, ``, `Name:`, `Phone (optional):`].join("\n");
  const mail = `mailto:${CONTACT.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  const wa = CONTACT.whatsapp ? `https://wa.me/${CONTACT.whatsapp}?text=${encodeURIComponent(lines.join("\n") + "\n\nCould you help us fix this?")}` : "";
  return `<div class="help">
    <div><strong>Need help fixing this?</strong>
    <p>No tech team? Tell us and we'll walk you through the fixes, or do them for you.</p></div>
    <div class="help-actions">
      ${wa ? `<a class="btn primary" href="${esc(wa)}" target="_blank" rel="noopener">Chat on WhatsApp</a>` : ""}
      <a class="btn ${wa ? "secondary" : "primary"}" href="${esc(mail)}">Email us</a>
    </div></div>`;
}

// Show absolute hosted MCP URL.
$("#mcp-url").textContent = `${location.origin}/mcp`;

// Tabs
document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) =>
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
    document.querySelectorAll<HTMLElement>("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== btn.dataset.tab));
    result.hidden = true;
  }),
);

function gradeColor(score: number) {
  return score >= 85 ? "good" : score >= 55 ? "ok" : "bad";
}

function ring(score: number, grade: string) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return `<div class="ring ${gradeColor(score)}" role="img" aria-label="Score ${score} out of 100, grade ${grade}">
    <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="${r}" class="track"/>${score > 0 ? `<circle cx="60" cy="60" r="${r}" class="value" stroke-dasharray="${(score / 100) * c} ${c}"/>` : ""}</svg>
    <div class="ring-label"><strong>${score}</strong><span>grade ${grade}</span></div></div>`;
}

function showLoading(msg: string) {
  result.hidden = false;
  result.innerHTML = `<p class="loading">${esc(msg)}</p>`;
}

// ---------- Store URL check ----------
$("#url-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = ($("#url-input") as HTMLInputElement).value.trim();
  if (!url) return;
  showLoading(`Checking ${url}… this takes about 10 seconds.`);
  try {
    const trust = fetch(`/api/trust?url=${encodeURIComponent(url)}`).then((r) => (r.ok ? (r.json() as Promise<TrustCheckResult>) : undefined)).catch(() => undefined);
    const res = await fetch(`/api/check?url=${encodeURIComponent(url)}`);
    if (res.status === 429) throw new Error("Too many checks from your network. Please wait a minute.");
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Check failed (HTTP ${res.status}).`);
    const checked = (await res.json()) as StoreCheckResult;
    renderStore(checked);
    if (checked.reachable) {
      const box = document.querySelector<HTMLElement>("#trust");
      if (box) {
        box.innerHTML = `<p class="loading">Checking trust signals…</p>`;
        const t = await trust;
        box.innerHTML = t ? renderTrust(t) : "";
      }
    }
  } catch (err) {
    result.innerHTML = `<p class="error">${esc((err as Error).message)}</p>`;
  }
});

const LEVEL_TEXT = {
  strong: "Most trust signals are in place.",
  "some-gaps": "Some trust signals are missing.",
  "many-gaps": "Many trust signals are missing. Look closer before buying, or before recommending this store.",
  unknown: "Trust signals could not be checked.",
};

function renderTrust(t: TrustCheckResult) {
  if (!t.reachable) return "";
  const icon = { pass: "✓", warn: "!", fail: "✕", info: "i" };
  return `<h3>Trust signals <span class="muted">${t.present} of ${t.applicable} present</span></h3>
    <p class="trust-level ${t.level}">${esc(LEVEL_TEXT[t.level])}</p>
    <ul class="checks">${t.signals.map((c) => `<li class="${c.status}"><span class="icon">${icon[c.status]}</span><div><strong>${esc(c.label)}</strong><p>${esc(c.detail)}</p>${c.fix && c.status !== "pass" ? `<p class="fix">${esc(c.fix)}</p>` : ""}</div></li>`).join("")}</ul>
    <p class="hint">Trust signals are facts we could verify on the public site. A missing signal is a reason to look closer, not proof that a store is fake. Had a bad experience with a store? <a href="/report-a-store/?url=${encodeURIComponent(t.host)}">Report it</a>.</p>`;
}

function renderStore(r: StoreCheckResult) {
  const icon = { pass: "✓", warn: "!", fail: "✕", info: "i" };
  result.innerHTML = `<div class="summary">${ring(r.score, r.grade)}
    <div><h2>${esc(r.url)}</h2><p>${r.reachable ? `${r.platform ? `Platform: ${esc(r.platform)} · ` : ""}checked ${new Date(r.checkedAt).toLocaleString("en-IN")}` : "Could not reach this store."}</p>
    ${r.productPage ? `<p class="muted">Product page checked: ${esc(r.productPage)}</p>` : ""}</div></div>
    <ul class="checks">${r.checks.map((c) => `<li class="${c.status}"><span class="icon">${icon[c.status]}</span><div><strong>${esc(c.label)}</strong><p>${esc(c.detail)}</p>${c.fix && c.status !== "pass" ? `<p class="fix">${esc(c.fix)}</p>` : ""}</div></li>`).join("")}</ul>
    <div id="trust" class="trust"></div>
    ${r.reachable ? helpBox(`Help with my store (${r.score}/100)`, [`We checked ${r.url} on openhaat.dev and it scored ${r.score}/100 (grade ${r.grade}).`, ...(() => { const gaps = r.checks.filter((c) => c.status === "fail" || c.status === "warn").map((c) => `- ${c.label}`); return gaps.length ? [`Checks to fix:`, ...gaps] : []; })()], r.score) : ""}
    <div class="cta"><p><strong>Fix it in minutes:</strong> export your products to Excel and check the file here. OpenHaat generates the structured data, feeds and llms.txt for you.</p>
    <button class="secondary" id="go-file">Check my catalog file</button></div>`;
  $("#go-file").addEventListener("click", () => (document.querySelector('[data-tab="file"]') as HTMLButtonElement).click());
}

// ---------- Catalog file check ----------
let current: { catalog: Catalog; name: string } | undefined;

async function readFileToCatalog(file: File): Promise<Catalog> {
  const ext = file.name.toLowerCase().split(".").pop();
  if (ext === "xlsx" || ext === "xlsm") {
    const { readSheet } = await import("read-excel-file/browser");
    return readRows((await readSheet(file)) as unknown[][]);
  }
  if (ext === "xls") throw new Error("Old .xls files are not supported. Save the sheet as .xlsx or .csv and try again.");
  const text = await file.text();
  if (ext === "json") {
    const data = JSON.parse(text);
    return readRecords(Array.isArray(data) ? data : data.products);
  }
  return readCsv(text);
}

async function handleFile(file: File) {
  showLoading(`Reading ${file.name}…`);
  try {
    const catalog = await readFileToCatalog(file);
    current = { catalog, name: file.name };
    renderCatalog(scoreCatalog(catalog), catalog, file.name);
  } catch (err) {
    result.innerHTML = `<p class="error">Could not read ${esc(file.name)}: ${esc((err as Error).message)}</p>`;
  }
}

const rowsText = (rows: number[]) => (rows.length ? (rows.length > 6 ? `rows ${rows.slice(0, 6).join(", ")} … +${rows.length - 6}` : `row${rows.length > 1 ? "s" : ""} ${rows.join(", ")}`) : "");

function renderIssues(issues: Issue[]) {
  if (!issues.length) return `<p class="good-note">No problems found. Nice work.</p>`;
  return `<ul class="issues">${issues.map((i) => `<li class="${i.severity}"><div><strong>${esc(i.message)}</strong> <span class="muted">${esc(rowsText(i.rows))}</span>${i.fix ? `<p class="fix">${esc(i.fix)}</p>` : ""}</div></li>`).join("")}</ul>`;
}

function renderCatalog(res: ScoreResult, catalog: Catalog, name: string) {
  const unused = Object.entries(catalog.columnMap).filter(([, f]) => !f).map(([h]) => h);
  result.innerHTML = `<div class="summary">${ring(res.score, res.grade)}
    <div><h2>${esc(name)}</h2><p>${res.itemCount} rows · ${res.productCount} products</p>
    ${unused.length ? `<p class="muted">Columns not used: ${esc(unused.join(", "))}</p>` : ""}</div></div>
    <div class="bars">${res.categories.map((c) => `<div class="bar"><span>${esc(c.label)}</span><div class="meter"><i class="${gradeColor(c.score)}" style="width:${c.score}%"></i></div><b>${c.score}</b></div>`).join("")}</div>
    <h3>Fixes</h3>${renderIssues(res.issues)}
    ${helpBox(`Help with my product catalog (${res.score}/100)`, [`Our product catalog (${res.productCount} products) scored ${res.score}/100 (grade ${res.grade}) on openhaat.dev.`, ...(res.issues.length ? [`Top fixes:`, ...res.issues.slice(0, 6).map((i) => `- ${i.message}`)] : [])], res.score)}
    <form id="export-form" class="export">
      <h3>Download agent-ready files</h3>
      <div class="row">
        <input id="store-name" type="text" placeholder="Store name" required>
        <input id="base-url" type="url" placeholder="https://yourstore.github.io (optional)">
        <button class="primary" type="submit">Download .zip</button>
      </div>
      <p class="hint">Product pages with schema.org data, UCP and ACP feeds, India details, llms.txt and a sitemap. Host the folder on GitHub Pages, Cloudflare Pages or your own server.</p>
    </form>`;
  $("#export-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!current) return;
    const storeName = ($("#store-name") as HTMLInputElement).value.trim() || "My Store";
    const baseUrl = ($("#base-url") as HTMLInputElement).value.trim() || undefined;
    const files = buildSite(current.catalog, {
      store: { name: storeName },
      baseUrl,
      mcpEndpoint: baseUrl ? `${location.origin}/ucp/mcp?feed=${encodeURIComponent(`${baseUrl.replace(/\/+$/, "")}/feeds/ucp-products.json`)}` : undefined,
    });
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    for (const [path, content] of files) zip.file(path, content);
    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${storeName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "store"}-agent-ready.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
}

const input = $("#file-input") as HTMLInputElement;
input.addEventListener("change", () => input.files?.[0] && handleFile(input.files[0]));
const drop = $("#drop");
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("over");
});
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  const f = e.dataTransfer?.files?.[0];
  if (f) handleFile(f);
});

$("#template-link").addEventListener("click", (e) => {
  e.preventDefault();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([templateCsv(true)], { type: "text/csv" }));
  a.download = "openhaat-catalog-template.csv";
  a.click();
});

$("#sample-link").addEventListener("click", async (e) => {
  e.preventDefault();
  const res = await fetch("/samples/messy-marketplace-export.csv");
  await handleFile(new File([await res.text()], "sample-marketplace-export.csv", { type: "text/csv" }));
});

// Deep link: /?url=example.com runs a check.
const q = new URLSearchParams(location.search).get("url");
if (q) {
  ($("#url-input") as HTMLInputElement).value = q;
  $("#url-form").dispatchEvent(new Event("submit"));
}

