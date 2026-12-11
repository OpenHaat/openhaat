export * from "./types.js";
export { detectColumns, normaliseHeader, type Field } from "./columns.js";
export * from "./parse.js";
export { readCsv, readRows, readRecords, slugify, type ReadOptions } from "./read.js";
export { validateCatalog, isValidGtin, isValidHsn, isValidFssai, isValidPincode, isValidGstin, COMMON_GST_RATES } from "./validate.js";
export { scoreCatalog } from "./score.js";
export { groupItems, variantLabel, type ProductGroup } from "./group.js";
export {
  indiaExtension, indiaFactsMarkdown, unitPricing, formatMoney, formatQuantity, countryName,
  INDIA_EXTENSION_KEY, INDIA_EXTENSION_VERSION, INDIA_EXTENSION_SCHEMA_URL,
} from "./export/india.js";
export { toAcpProducts, indiaCompanion, ACP_FEED_VERSION, type AcpExportOptions } from "./export/acp.js";
export { toUcpProducts, ucpProfile, UCP_VERSION, type UcpProduct, type UcpExportOptions } from "./export/ucp.js";
export { productJsonLd } from "./export/jsonld.js";
export { buildSite, pageSlug, type SiteOptions, type SiteFiles } from "./export/site.js";
export { searchCatalog, lookupCatalog, getProduct, deliversTo, type SearchRequest } from "./ucp-catalog.js";
export {
  checkStoreUrl, extractJsonLd, detectPlatform, blockedAgents,
  type Fetcher, type FetchResult, type StoreCheck, type StoreCheckResult, type CheckStatus,
} from "./check.js";
export { templateCsv, TEMPLATE_COLUMNS } from "./template.js";
export {
  checkStoreTrust, isGstinChecksumValid, lookalikeOf, registrableDomain,
  type TrustCheckResult, type TrustSignal,
} from "./trust.js";
export { KNOWN_BRAND_DOMAINS } from "./brands.js";
