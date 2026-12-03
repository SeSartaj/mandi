import type { TFunction } from "i18next";
import { localizeAddress } from "@/features/shared/labels";

export type AddressFieldValue =
  | string
  | number
  | {
      name_en?: string;
      name_fa?: string;
      name_ps?: string;
      name?: string;
    }
  | null
  | undefined;

type AddressFields = {
  province?: AddressFieldValue;
  district?: AddressFieldValue;
  village?: AddressFieldValue;
  street?: AddressFieldValue;
  market?: AddressFieldValue;
  floor?: AddressFieldValue;
  house_number?: AddressFieldValue;
  neighborhood?: AddressFieldValue;
  landmark?: AddressFieldValue;
  address?: AddressFieldValue;
};

const addressKey = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase();

export function localizedAddressValue(value: AddressFieldValue, language: string) {
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (!value) return "";
  const locale = language.split("-")[0];
  const preferred = locale === "en" ? "name_en" : locale === "ps" ? "name_ps" : "name_fa";
  return (
    value[preferred]?.trim() ||
    value.name_fa?.trim() ||
    value.name_ps?.trim() ||
    value.name_en?.trim() ||
    value.name?.trim() ||
    ""
  );
}

export function formatAddress1(
  fields: AddressFields,
  language: string,
  t: TFunction,
) {
  const province = localizedAddressValue(fields.province, language);
  const district = localizedAddressValue(fields.district, language);
  const village = localizedAddressValue(fields.village, language);
  const street = localizedAddressValue(fields.street, language);
  const market = localizedAddressValue(fields.market, language);
  const floor = localizedAddressValue(fields.floor, language);
  const houseNumber = localizedAddressValue(fields.house_number, language);
  const label = (key: string, field: string, value: string) => {
    if (!value) return "";
    const prefix = t(key, { [field]: "" }).trim();
    return value.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase() + " ")
      ? value : t(key, { [field]: value });
  };
  const parts = [
    label("Province {{name}}", "name", province),
    label("District {{name}}", "name", district),
    village,
    street && street !== village && label("Street {{name}}", "name", street),
    market && ![village, street].includes(market) && label("Market {{name}}", "name", market),
    label("Floor {{floor}}", "floor", floor),
    label("House number {{number}}", "number", houseNumber),
  ].filter((part): part is string => typeof part === "string" && Boolean(part.trim()));

  return parts.join(language.split("-")[0] === "en" ? ", " : "، ");
}

/** Additional address text, omitting components already shown on the first line. */
export function formatAddress2(fields: AddressFields, language: string) {
  const seen = new Set(
    [fields.province, fields.district, fields.village, fields.street, fields.market, fields.floor, fields.house_number]
      .map((value) => addressKey(localizedAddressValue(value, language)))
      .filter(Boolean),
  );
  const rawDescription = localizedAddressValue(fields.address, language);
  const description = language.split("-")[0] === "en" ? rawDescription : localizeAddress(rawDescription);
  const values = description ? description.split(" · ") : [
    localizedAddressValue(fields.neighborhood, language),
    localizedAddressValue(fields.landmark, language),
  ];
  return values.filter((value) => {
    const key = addressKey(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(language.split("-")[0] === "en" ? ", " : "، ");
}
