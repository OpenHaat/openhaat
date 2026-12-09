// Copies example catalogs into public/samples so the site can offer them.
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../../examples");
const dest = resolve(here, "../public/samples");
mkdirSync(dest, { recursive: true });
for (const f of readdirSync(src)) if (f.endsWith(".csv")) cpSync(resolve(src, f), resolve(dest, f));
