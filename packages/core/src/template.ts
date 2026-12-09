/** The recommended OpenHaat catalog template (CSV). Opens in Excel and Google Sheets. */

export const TEMPLATE_COLUMNS = [
  "SKU", "Product Name", "Description", "Brand", "Category", "Selling Price", "MRP", "Stock",
  "Barcode (GTIN)", "HSN Code", "GST %", "Country of Origin", "Net Quantity", "Manufacturer",
  "Manufacturer Address", "FSSAI License Number", "Veg/Non-Veg", "Image 1", "Image 2", "Product URL",
  "Serviceable Pincodes", "COD Available", "Return Days", "Group ID", "Color", "Size",
] as const;

const EXAMPLE: Record<(typeof TEMPLATE_COLUMNS)[number], string> = {
  "SKU": "ATTA-5KG",
  "Product Name": "Whole Wheat Chakki Atta 5 kg",
  "Description": "Stone-ground whole wheat atta made from MP Sharbati wheat. Soft rotis, no maida, no preservatives.",
  "Brand": "Your Brand",
  "Category": "Grocery > Atta & Flours",
  "Selling Price": "299",
  "MRP": "340",
  "Stock": "120",
  "Barcode (GTIN)": "",
  "HSN Code": "11010000",
  "GST %": "0",
  "Country of Origin": "India",
  "Net Quantity": "5 kg",
  "Manufacturer": "Your Company Pvt Ltd",
  "Manufacturer Address": "Plot 12, Industrial Area, Indore, Madhya Pradesh 452001",
  "FSSAI License Number": "",
  "Veg/Non-Veg": "Veg",
  "Image 1": "https://example.com/images/atta-5kg.jpg",
  "Image 2": "",
  "Product URL": "",
  "Serviceable Pincodes": "All India",
  "COD Available": "Yes",
  "Return Days": "7",
  "Group ID": "",
  "Color": "",
  "Size": "",
};

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function templateCsv(withExample = true): string {
  const rows = [TEMPLATE_COLUMNS.map(csvCell).join(",")];
  if (withExample) rows.push(TEMPLATE_COLUMNS.map((c) => csvCell(EXAMPLE[c])).join(","));
  return rows.join("\n") + "\n";
}
