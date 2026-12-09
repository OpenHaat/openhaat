/** Money in minor units (paise for INR), the same convention as UCP and ACP. */
export interface Money {
  amount: number;
  currency: string;
}

export type QuantityUnit =
  | "mg" | "g" | "kg" | "ml" | "l" | "mm" | "cm" | "m" | "sq_m" | "pc" | "pair" | "set" | "dozen";

export interface Quantity {
  value: number;
  unit: QuantityUnit;
}

export interface Party {
  name: string;
  address?: string;
}

export type AvailabilityStatus =
  | "in_stock" | "limited_stock" | "backorder" | "preorder" | "out_of_stock" | "discontinued";

/**
 * One sellable item (a SKU / variant) after reading and cleaning a catalog row.
 * Rows that share `groupId` become variants of one product.
 */
export interface CatalogItem {
  /** Row number in the source file (1 = first data row). */
  row: number;
  id: string;
  groupId?: string;
  sku?: string;
  title: string;
  productTitle?: string;
  description?: string;
  brand?: string;
  category?: string;
  url?: string;
  images: string[];
  price?: Money;
  mrp?: Money;
  availability?: AvailabilityStatus;
  stockQuantity?: number;
  gtin?: string;
  hsnCode?: string;
  gstRate?: number;
  countryOfOrigin?: string;
  netQuantity?: Quantity;
  manufacturer?: Party;
  packer?: Party;
  importer?: Party;
  marketedBy?: Party;
  consumerCare?: { email?: string; phone?: string; address?: string; url?: string };
  fssaiLicense?: string;
  vegStatus?: "veg" | "non_veg";
  shelfLife?: string;
  isFood?: boolean;
  color?: string;
  size?: string;
  material?: string;
  allIndia?: boolean;
  serviceablePincodes?: string[];
  shipsFromPincode?: string;
  dispatchDays?: number;
  codAvailable?: boolean;
  returnType?: "return" | "replacement" | "none";
  returnWindowDays?: number;
  returnPolicyUrl?: string;
  tags: string[];
  /** Values that were present in the row but could not be understood. */
  unparsed: Record<string, string>;
}

/** Store-level details that apply to every item. */
export interface StoreInfo {
  name: string;
  baseUrl?: string;
  gstin?: string;
  currency?: string;
  returnPolicyUrl?: string;
  shippingPolicyUrl?: string;
  privacyPolicyUrl?: string;
  termsUrl?: string;
  contactEmail?: string;
  contactPhone?: string;
}

export type Severity = "error" | "warning" | "info";

export interface Issue {
  severity: Severity;
  code: string;
  field?: string;
  message: string;
  fix?: string;
  /** Row numbers affected (1-based data rows). */
  rows: number[];
}

export interface Catalog {
  items: CatalogItem[];
  /** Column header -> detected field, for transparency. */
  columnMap: Record<string, string | null>;
  parseIssues: Issue[];
}

export interface ScoreCategory {
  key: string;
  label: string;
  score: number;
  weight: number;
}

export interface ScoreResult {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  categories: ScoreCategory[];
  issues: Issue[];
  itemCount: number;
  productCount: number;
}
