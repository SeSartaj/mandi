import type { TFunction } from "i18next";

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
  fields: {
    province?: AddressFieldValue;
    district?: AddressFieldValue;
    village?: AddressFieldValue;
    market?: AddressFieldValue;
    floor?: AddressFieldValue;
    house_number?: AddressFieldValue;
  },
  language: string,
  t: TFunction,
) {
  const province = localizedAddressValue(fields.province, language);
  const district = localizedAddressValue(fields.district, language);
  const village = localizedAddressValue(fields.village, language);
  const market = localizedAddressValue(fields.market, language);
  const floor = localizedAddressValue(fields.floor, language);
  const houseNumber = localizedAddressValue(fields.house_number, language);
  const parts = [
    province && t("Province {{name}}", { name: province }),
    district && t("District {{name}}", { name: district }),
    village,
    market && t("Market {{name}}", { name: market }),
    floor && t("Floor {{floor}}", { floor }),
    houseNumber && t("House number {{number}}", { number: houseNumber }),
  ].filter((part): part is string => Boolean(part?.trim()));

  return parts.join(language.split("-")[0] === "en" ? ", " : "، ");
}
