import { useCallback } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useTranslation } from "react-i18next";
import { Popup } from "maplibre-gl";
import {
  Boxes,
  Building2,
  ClipboardList,
  Database,
  FileCheck2,
  Factory,
  Hospital,
  Pill,
  Ship,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";
import { useLocationName } from "@/features/establishments/registry";
import { choiceLabel } from "@/features/shared/labels";
import {
  formatAddress1,
  formatAddress2,
  localizedAddressValue,
  type AddressFieldValue,
} from "@/features/establishments/address";

export type EstablishmentPopupItem = {
  name: string;
  name_en?: string;
  kind?: string;
  area?: AddressFieldValue;
  address?: AddressFieldValue;
  province?: AddressFieldValue;
  province_local?: AddressFieldValue;
  district?: AddressFieldValue;
  district_local?: AddressFieldValue;
  neighborhood?: AddressFieldValue;
  village?: AddressFieldValue;
  street?: AddressFieldValue;
  house_number?: AddressFieldValue;
  floor?: AddressFieldValue;
  market?: AddressFieldValue;
  landmark?: AddressFieldValue;
  owner?: AddressFieldValue;
  owner_name?: AddressFieldValue;
  owner_phone?: AddressFieldValue;
  href?: string;
  systems?: string[];
};

export type MapEstablishment = EstablishmentPopupItem & {
  id: string;
  kind: string;
  latitude: number;
  longitude: number;
};

const typeIcons: Record<string, LucideIcon> = {
  pharmacy: Pill,
  wholesaler: Boxes,
  importer: Ship,
  factory: Factory,
  hospital: Hospital,
  clinic: Stethoscope,
};

const systemIcons: Record<string, LucideIcon> = {
  licensing: FileCheck2,
  survey: ClipboardList,
};

export function useEstablishmentMapPopup() {
  const { t, i18n } = useTranslation();
  const locationName = useLocationName();
  return useCallback(
    (item: EstablishmentPopupItem) => {
      const content = document.createElement("div");
      content.dir = i18n.language === "en" ? "ltr" : "rtl";
      const Icon = typeIcons[item.kind ?? ""] ?? Building2;
      const addressFields = {
          province: locationName(
            localizedAddressValue(item.province, i18n.language),
            localizedAddressValue(item.province_local, i18n.language),
          ),
          district: locationName(
            localizedAddressValue(item.district, i18n.language),
            localizedAddressValue(item.district_local, i18n.language),
          ),
          village: item.village,
          street: item.street,
          market: item.market,
          floor: item.floor,
          house_number: item.house_number,
          neighborhood: item.neighborhood,
          landmark: item.landmark,
          address: item.address,
        };
      const address1 = formatAddress1(
        addressFields,
        i18n.language,
        t,
      );
      const address2 = formatAddress2(addressFields, i18n.language);
      const areaLabel = localizedAddressValue(item.area, i18n.language);
      const locale = (i18n.resolvedLanguage || i18n.language || "en").split("-")[0];
      // Registries store the native name in `name`; use it for Dari and Pashto
      // and only fall back to `name_en` when the UI is English.
      const name = (locale === "en" ? item.name_en : "") || item.name || t("Establishment");
      const kindLabel = item.kind ? t(choiceLabel(item.kind)) : "";
      // Licensing stores the applicant as the establishment's owner. The
      // multilingual `owner_name` keeps Dari/Pashto users on the native spelling.
      const owner =
        localizedAddressValue(item.owner_name, i18n.language) ||
        localizedAddressValue(item.owner, i18n.language);
      const ownerPhone = localizedAddressValue(item.owner_phone, i18n.language);
      const renderContent = () => (
        <div className="w-full min-w-0 space-y-2 text-[13px] leading-5 text-slate-900">
          <div className="flex min-w-0 items-start gap-2 pe-7">
            <Icon className="mt-0.5 size-3.5 shrink-0 text-teal-700" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              {item.href ? (
                <a
                  href={item.href}
                  dir="auto"
                  className="block min-w-0 text-[13px] leading-5 font-semibold text-sky-700 hover:underline"
                >
                  {name}
                </a>
              ) : (
                <span dir="auto" className="block min-w-0 text-[13px] leading-5 font-semibold">
                  {name}
                </span>
              )}
              {kindLabel ? (
                <p dir="auto" className="text-[11px] leading-4 font-medium text-slate-500">
                  {kindLabel}
                </p>
              ) : null}
              {item.systems?.length ? (
                <div className="mt-1 flex items-center gap-1.5">
                  {item.systems.map((system) => {
                    const SystemIcon = systemIcons[system] ?? Database;
                    const label = t(system[0].toUpperCase() + system.slice(1));
                    return (
                      <span
                        key={system}
                        title={label}
                        aria-label={label}
                        className="inline-flex size-5 items-center justify-center rounded-full bg-slate-100 text-slate-600"
                      >
                        <SystemIcon className="size-3" aria-hidden="true" />
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </div>
            {areaLabel && (
              <span
                dir="auto"
                className="ms-auto shrink-0 rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] leading-4 font-medium text-teal-800"
              >
                {t("Area")}: {areaLabel} <span dir="ltr">m²</span>
              </span>
            )}
          </div>
          {owner || ownerPhone ? (
            <div className="grid grid-cols-2 gap-2 border-t border-slate-200 pt-1.5">
              <div className="grid min-w-0 gap-0.5">
                <span className="text-[10px] leading-4 font-medium text-slate-500">
                  {t("Owner")}
                </span>
                <span dir="auto" className="text-[13px] leading-5 break-words text-slate-800">
                  {owner || "—"}
                </span>
              </div>
              <div className="grid min-w-0 gap-0.5">
                <span className="text-[10px] leading-4 font-medium text-slate-500">
                  {t("Phone")}
                </span>
                <span className="text-[13px] leading-5 break-all text-slate-800">
                  <bdi dir="ltr">{ownerPhone || "—"}</bdi>
                </span>
              </div>
            </div>
          ) : null}
          <div className="grid gap-0.5 border-t border-slate-200 pt-1.5">
            <span className="text-[10px] leading-4 font-medium text-slate-500">{t("Address")}</span>
            <span dir="auto" className="text-[13px] leading-5 break-words text-slate-800">
              {address1 || address2 || "—"}
            </span>
            {address1 && address2 && !address1.includes(address2) ? (
              <span dir="auto" className="text-[13px] leading-5 break-words text-slate-800">
                {address2}
              </span>
            ) : null}
          </div>
        </div>
      );
      const popup = new Popup({
        offset: 25,
        closeOnClick: false,
        className: `establishment-map-popup ${content.dir === "rtl" ? "establishment-map-popup-rtl" : "establishment-map-popup-ltr"}`,
      }).setDOMContent(content);
      // Marker popups can reopen. Mount for each opening, and release the React
      // root on close rather than leaving a permanently unmounted popup attached.
      let root: ReturnType<typeof createRoot> | null = null;
      popup.on("close", () => {
        queueMicrotask(() => {
          if (popup.isOpen()) return;
          root?.unmount();
          root = null;
        });
      });
      popup.on("open", () => {
        if (!root) {
          root = createRoot(content);
          flushSync(() => root!.render(renderContent()));
          popup.setDOMContent(content);
        }
        const popupElement = popup.getElement();
        if (popupElement) popupElement.style.zIndex = "20";
      });
      return popup;
    },
    [i18n.language, locationName, t],
  );
}
