import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readCsv } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "../../..");
export const examples = (name: string) => readCsv(readFileSync(join(root, "examples", name), "utf8"));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".json") ? [p] : [];
  });
}

/** Ajv loaded with the official ACP and UCP schemas plus the OpenHaat India extension. */
export function makeAjv() {
  const ajv = new (Ajv2020 as any)({ strict: false, allErrors: true, validateSchema: false });
  (addFormats as any)(ajv);
  for (const f of walk(join(here, "fixtures/schemas/ucp-2026-08-25"))) ajv.addSchema(JSON.parse(readFileSync(f, "utf8")));
  ajv.addSchema(JSON.parse(readFileSync(join(here, "fixtures/schemas/acp-feed-2026-04-17.json"), "utf8")));
  ajv.addSchema(JSON.parse(readFileSync(join(root, "spec/india-extension/v0.1/schema.json"), "utf8")));
  return ajv;
}

export const ACP = "https://example.com/schemas/feed/bundle.schema.json";
export const UCP = "https://ucp.dev/schemas";
export const INDIA = "https://openhaat.dev/spec/india-extension/v0.1/schema.json";

export function expectValid(ajv: any, ref: string, data: unknown) {
  const validate = ajv.getSchema(ref);
  if (!validate) throw new Error(`Schema not found: ${ref}`);
  const ok = validate(data);
  if (!ok) throw new Error(`${ref} validation failed:\n${JSON.stringify(validate.errors.slice(0, 8), null, 2)}`);
}
