import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, errorMessage, type Establishment, type Page } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Can } from "@/components/Can";

export default function MergeEstablishment({ establishment }: { establishment: Establishment }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [duplicate, setDuplicate] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["merge-candidates", search],
    enabled: search.length >= 2,
    queryFn: async () =>
      (
        await api.get<Page<Establishment>>("/establishments/", {
          params: { search, kind: establishment.kind },
        })
      ).data,
  });
  const mutation = useMutation({
    mutationFn: () =>
      api.post(`/establishments/${establishment.id}/merge/`, { duplicate_id: duplicate }),
    onSuccess: () => {
      setDuplicate("");
      setConfirmed(false);
      client.invalidateQueries({ queryKey: ["establishments"] });
      client.invalidateQueries({ queryKey: ["establishment", establishment.id] });
    },
  });
  return (
    <Can
      permissions={["establishments.change_establishment", "establishments.change_sourcelink"]}
      operator="and"
    >
      <details className="space-y-3 rounded-lg border p-4 print:hidden">
        <summary>{t("Resolve duplicate establishment")}</summary>
        <p>
          {t(
            "The selected duplicate's inspections and source links will move into this establishment. Historical snapshots remain unchanged. Conflicting source or collection identities must be resolved first.",
          )}
        </p>
        <label className="block space-y-1">
          <span>{t("Search duplicate")}</span>
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setDuplicate("");
              setConfirmed(false);
            }}
          />
        </label>
        <label className="block space-y-1">
          <span>{t("Duplicate establishment")}</span>
          <select
            className="w-full rounded border p-2"
            value={duplicate}
            onChange={(e) => {
              setDuplicate(e.target.value);
              setConfirmed(false);
            }}
          >
            <option value="">{t("Select")}</option>
            {query.data?.results
              .filter((row) => row.id !== establishment.id)
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name} · {row.id.slice(0, 8)}
                </option>
              ))}
          </select>
        </label>
        <label className="block">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />{" "}
          {t("I verified these records represent the same establishment.")}
        </label>
        <Button
          variant="destructive"
          disabled={!confirmed || !duplicate || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {t("Merge duplicate into this record")}
        </Button>
        {(mutation.error || query.error) && (
          <p role="alert">{errorMessage(mutation.error || query.error)}</p>
        )}
        {mutation.isSuccess && <p role="status">{t("Duplicate merged.")}</p>}
      </details>
    </Can>
  );
}
