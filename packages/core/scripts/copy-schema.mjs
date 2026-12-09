// Copies the India extension schema from /spec into the package so it ships on npm.
import { mkdirSync, copyFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../../spec/india-extension/v0.1/schema.json");
const dest = resolve(here, "../schema/india-v0.1.json");
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(src, dest);
