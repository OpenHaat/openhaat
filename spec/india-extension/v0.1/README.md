# OpenHaat India Commerce Extension v0.1 (draft)

AI shopping agents can now discover and buy products through open protocols:
[UCP](https://ucp.dev) (Google, Shopify and partners) and
[ACP](https://agenticcommerce.dev) (OpenAI, Stripe). Neither has fields for what
Indian shoppers and Indian law care about: **MRP, HSN/GST, FSSAI, net quantity,
country of origin, manufacturer/packer details, pincode serviceability, COD.**

This extension defines those fields once, so every Indian merchant, platform and
agent can use the same names.

- Schema: [`schema.json`](./schema.json) (JSON Schema 2020-12)
- Key: `dev.openhaat.india`
- Status: **draft**. Field names may still change before v1.0. Discuss changes in
  GitHub Discussions.

## Fields

| Field | Type | Meaning |
|---|---|---|
| `mrp` | price (paise) | Maximum Retail Price, inclusive of taxes. Selling price must not exceed it. |
| `gtin` | string | GS1 barcode number (GTIN-8/12/13/14). |
| `hsn_code` | string | 4/6/8-digit HSN code. |
| `gst_rate` | number | GST rate in percent, as declared by the seller. |
| `country_of_origin` | `IN`, `CN`, ... | ISO 3166-1 alpha-2. |
| `net_quantity` | `{value, unit}` | Declared net quantity, e.g. `{ "value": 500, "unit": "g" }`. |
| `unit_sale_price` | `{price, per}` | Price per 1 kg / 1 l / 1 pc. |
| `manufacturer`, `packer`, `importer`, `marketed_by` | `{name, address}` | Businesses named on the pack. |
| `consumer_care` | `{email, phone, address, url}` | Business consumer care contact. |
| `food.fssai_license` | 14 digits | FSSAI licence/registration number. |
| `food.veg_status` | `veg` / `non_veg` | FSSAI veg/non-veg mark. |
| `food.shelf_life` | string | As declared. |
| `delivery.all_india` | boolean | Delivers to all serviceable pincodes. |
| `delivery.serviceable_pincodes` | `["560001", "560001-560099"]` | Pincodes or inclusive ranges. |
| `delivery.ships_from_pincode` | 6 digits | Dispatch location. |
| `delivery.dispatch_days` | integer | Business days to dispatch. |
| `delivery.cod_available` | boolean | Cash on delivery. |
| `returns` | `{type, window_days, policy_url}` | Return/replacement policy. |
| `seller` | `{name, gstin}` | Seller of record. |

Money is always in **minor units (paise)** with a currency code, the same as UCP
and ACP: ₹1,299.00 is `{ "amount": 129900, "currency": "INR" }`.

**Privacy rule:** every field describes a product or a business. Never put a
private person's details in this extension.

## Where it goes

### UCP (Universal Commerce Protocol)

UCP products and variants have a `metadata` object for business-defined data.
Put the extension there, keyed by `dev.openhaat.india`:

```json
{
  "id": "atta-5kg",
  "title": "Whole Wheat Atta 5 kg",
  "description": { "plain": "Stone-ground whole wheat atta." },
  "price": { "amount": 29900, "currency": "INR" },
  "list_price": { "amount": 34000, "currency": "INR" },
  "metadata": {
    "dev.openhaat.india": {
      "spec_version": "0.1",
      "mrp": { "amount": 34000, "currency": "INR" },
      "hsn_code": "11010000",
      "country_of_origin": "IN",
      "net_quantity": { "value": 5, "unit": "kg" },
      "food": { "fssai_license": "10012345000123", "veg_status": "veg" },
      "delivery": { "serviceable_pincodes": ["560001-560099"], "cod_available": true }
    }
  }
}
```

Tested against UCP release `2026-08-25`.

### ACP (Agentic Commerce Protocol)

ACP product feeds (`2026-04-17`) do not allow extra fields on products or
variants. OpenHaat therefore:

1. maps what ACP *can* carry: MRP → `list_price`, GTIN → `barcodes`,
   unit sale price → `unit_price`, seller → `seller`;
2. adds the key India details (net quantity, origin, veg/non-veg, FSSAI,
   manufacturer) to the variant's markdown description, so agents can read them;
3. publishes the full extension in a companion file, `openhaat-india.json`,
   keyed by variant id.

### schema.org

For web pages, OpenHaat emits schema.org `Product` JSON-LD: `gtin`, `sku`,
`brand`, `countryOfOrigin`, an `Offer` in `INR` with MRP as a `ListPrice`
`UnitPriceSpecification`, `hasMerchantReturnPolicy`, and `additionalProperty`
entries for HSN, net quantity and FSSAI.

## Validation rules (beyond the schema)

Reported by `openhaat validate`:

- **Error:** selling price above MRP.
- **Error:** GTIN with a wrong check digit.
- **Warning:** GST rate outside the commonly used slabs (0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40).
- **Warning:** food items without an FSSAI number or veg/non-veg mark.
- **Warning:** packaged goods without net quantity, country of origin or manufacturer/packer.

These are data-quality checks, not legal advice. Sellers remain responsible for
their own declarations.

## Changes

- **v0.1 (December 2026):** first draft.
