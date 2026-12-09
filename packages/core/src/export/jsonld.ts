/** schema.org Product JSON-LD for product pages (read by search engines and AI crawlers). */
import { isValidGtin } from "../validate.js";
import type { CatalogItem, StoreInfo } from "../types.js";
import { countryName, formatQuantity } from "./india.js";

const AVAIL: Record<string, string> = {
  in_stock: "https://schema.org/InStock",
  limited_stock: "https://schema.org/LimitedAvailability",
  backorder: "https://schema.org/BackOrder",
  preorder: "https://schema.org/PreOrder",
  out_of_stock: "https://schema.org/OutOfStock",
  discontinued: "https://schema.org/Discontinued",
};

const rupees = (paise: number) => (paise / 100).toFixed(2);

export function productJsonLd(item: CatalogItem, store: StoreInfo, pageUrl?: string): Record<string, unknown> {
  const ld: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: item.title,
    sku: item.sku ?? item.id,
  };
  if (item.description) ld.description = item.description;
  if (item.images.length) ld.image = item.images;
  if (item.brand) ld.brand = { "@type": "Brand", name: item.brand };
  if (item.gtin && isValidGtin(item.gtin)) ld.gtin = item.gtin;
  if (item.category) ld.category = item.category;
  if (item.color) ld.color = item.color;
  if (item.size) ld.size = item.size;
  if (item.material) ld.material = item.material;
  if (item.countryOfOrigin) ld.countryOfOrigin = { "@type": "Country", name: countryName(item.countryOfOrigin) };
  const maker = item.manufacturer;
  if (maker) ld.manufacturer = { "@type": "Organization", name: maker.name, ...(maker.address ? { address: maker.address } : {}) };
  const props: { "@type": string; name: string; value: string }[] = [];
  if (item.hsnCode) props.push({ "@type": "PropertyValue", name: "HSN Code", value: item.hsnCode });
  if (item.netQuantity) props.push({ "@type": "PropertyValue", name: "Net Quantity", value: formatQuantity(item.netQuantity) });
  if (item.fssaiLicense) props.push({ "@type": "PropertyValue", name: "FSSAI Licence No.", value: item.fssaiLicense });
  if (item.vegStatus) props.push({ "@type": "PropertyValue", name: "Food Type", value: item.vegStatus === "veg" ? "Vegetarian" : "Non-Vegetarian" });
  if (item.packer) props.push({ "@type": "PropertyValue", name: "Packed By", value: [item.packer.name, item.packer.address].filter(Boolean).join(", ") });
  if (item.importer) props.push({ "@type": "PropertyValue", name: "Imported By", value: [item.importer.name, item.importer.address].filter(Boolean).join(", ") });
  if (props.length) ld.additionalProperty = props;

  const price = item.price ?? item.mrp;
  if (price) {
    const offer: Record<string, unknown> = {
      "@type": "Offer",
      price: rupees(price.amount),
      priceCurrency: price.currency,
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: store.name },
    };
    if (pageUrl ?? item.url) offer.url = pageUrl ?? item.url;
    if (item.availability) offer.availability = AVAIL[item.availability];
    if (item.mrp && item.mrp.amount > price.amount) {
      offer.priceSpecification = [{
        "@type": "UnitPriceSpecification",
        priceType: "https://schema.org/ListPrice",
        price: rupees(item.mrp.amount),
        priceCurrency: item.mrp.currency,
      }];
    }
    const days = item.returnWindowDays;
    if (days !== undefined || item.returnPolicyUrl || store.returnPolicyUrl) {
      offer.hasMerchantReturnPolicy = {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "IN",
        ...(days === 0 || item.returnType === "none"
          ? { returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted" }
          : days !== undefined
            ? { returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow", merchantReturnDays: days }
            : {}),
        ...(item.returnPolicyUrl ?? store.returnPolicyUrl ? { merchantReturnLink: item.returnPolicyUrl ?? store.returnPolicyUrl } : {}),
      };
    }
    if (item.allIndia || item.serviceablePincodes?.length) {
      offer.eligibleRegion = { "@type": "Country", name: "IN" };
    }
    ld.offers = offer;
  }
  return ld;
}
