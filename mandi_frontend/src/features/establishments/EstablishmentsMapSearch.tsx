import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { choiceLabel } from "@/features/shared/labels";
import { TYPE_COLORS } from "./map-markers";
import type { MapEstablishment } from "./useEstablishmentMapPopup";

export default function EstablishmentsMapSearch({
  search,
  results,
  loading = false,
  onSearchChange,
  onSelect,
}: {
  search: string;
  results: MapEstablishment[];
  loading?: boolean;
  onSearchChange: (search: string) => void;
  onSelect: (row: MapEstablishment) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const showResults = open && Boolean(search.trim());
  // Search hits the whole registry, so a couple of characters are enough.
  const tooShort = search.trim().length < 2;

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return (
    <div
      ref={container}
      className="establishments-map-searchbox"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          input.current?.focus();
          setOpen(false);
        }
      }}
    >
      <Search className="establishments-map-search-icon" aria-hidden="true" />
      <Input
        ref={input}
        type="text"
        role="searchbox"
        inputMode="search"
        autoComplete="off"
        value={search}
        placeholder={t("Search establishments")}
        aria-label={t("Search establishments")}
        aria-controls={showResults ? resultsId : undefined}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          onSearchChange(event.target.value);
          setOpen(true);
        }}
        className="establishments-map-search-input"
      />
      {search && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="establishments-map-search-clear"
          aria-label={t("Clear search")}
          onClick={() => {
            onSearchChange("");
            input.current?.focus();
            setOpen(false);
          }}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      )}
      {showResults && (
        <div id={resultsId} className="establishments-map-search-results">
          {results.length ? (
            results.map((row) => (
              <button
                key={row.id}
                type="button"
                className="establishments-map-search-result"
                onClick={() => {
                  onSearchChange(row.name);
                  setOpen(false);
                  onSelect(row);
                }}
              >
                <span
                  className="establishments-map-search-result-dot"
                  style={{ backgroundColor: TYPE_COLORS[row.kind] ?? "#475569" }}
                  aria-hidden="true"
                />
                <span className="establishments-map-search-result-text">
                  <strong>{row.name || t("Establishment")}</strong>
                  <small>{t(choiceLabel(row.kind))}</small>
                </span>
              </button>
            ))
          ) : (
            <div className="establishments-map-search-empty" role="status">
              {tooShort
                ? t("Type at least 2 characters to search.")
                : loading
                  ? t("Searching…")
                  : t("No matching establishments.")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
