import { FieldSupport } from "@/components/ui/field-support";
import { CancelButton, SaveButton } from "@/components/public/ActionButton";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useWatch } from "react-hook-form";
import { FileSpreadsheet } from "lucide-react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { DialogClose } from "@/components/ui/dialog";
import CustomFileInput from "@/components/ui/custom/CustomFileInput";
import CustomForm from "@/components/ui/custom/CustomForm";
import FormInput from "@/components/ui/custom/CustomInput";
import type { Checklist } from "@/lib/api";
import { api, errorMessage, fileUrl } from "@/lib/api";
import { notify } from "@/lib/notify";

type ChecklistValues = {
  code: string;
  name: string;
  xlsform: File | null;
  require_location: boolean;
  require_photo: boolean;
  is_test: boolean;
  minimum_duration: number;
};

export default function ChecklistForm({
  existing,
  onClose,
}: {
  existing?: Checklist;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const form = useForm<ChecklistValues>({
    defaultValues: {
      code: existing?.code ?? "",
      name: existing?.name ?? "",
      xlsform: null,
      require_location: existing?.require_location ?? false,
      require_photo: existing?.require_photo ?? false,
      is_test: existing?.is_test ?? false,
      minimum_duration: existing?.minimum_duration ?? 0,
    },
  });
  const file = useWatch({ control: form.control, name: "xlsform" });
  const [reading, setReading] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setReading(false);
      setMetadataError(null);
      return;
    }
    const controller = new AbortController();
    const body = new FormData();
    body.append("xlsform", file);
    setReading(true);
    setMetadataError(null);
    api
      .post<Partial<Record<"name" | "code", string>>>(
        "/checklists/metadata/",
        body,
        { signal: controller.signal },
      )
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        for (const field of ["name", "code"] as const) {
          // Never overwrite existing records or values the user has edited.
          if (!form.getFieldState(field).isDirty && !existing) {
            form.setValue(field, data[field] ?? "", { shouldValidate: true });
          }
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMetadataError(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setReading(false);
      });
    return () => controller.abort();
  }, [file, form, existing]);
  const mutation = useMutation({
    mutationFn: async (values: ChecklistValues) => {
      const body = new FormData();
      if (!existing || existing.collection.status === "not_deployed") {
        body.append("code", values.code);
      }
      body.append("name", values.name);
      body.append("require_location", String(values.require_location));
      body.append("require_photo", String(values.require_photo));
      if (!existing || existing.collection.status === "not_deployed") {
        body.append("is_test", String(values.is_test));
      }
      body.append("minimum_duration", String(values.minimum_duration));
      if (values.xlsform) body.append("xlsform", values.xlsform);
      return (
        existing
          ? await api.patch(`/checklists/${existing.id}/`, body)
          : await api.post("/checklists/", body)
      ).data;
    },
    onSuccess: () => {
      notify.success(
        t(existing ? "{{entity}} updated." : "{{entity}} created.", {
          entity: t("Checklist"),
        }),
      );
      client.invalidateQueries({ queryKey: ["checklists"] });
      client.invalidateQueries({ queryKey: ["form-checklists"] });
      onClose();
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  return (
    <CustomForm
      busy={mutation.isPending}
      form={form}
      onSubmit={(values) => mutation.mutate(values)}
      className="space-y-4"
    >
      <CustomFileInput
        form={form}
        name="xlsform"
        label={t("XLSForm")}
        accept={{
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
          "application/vnd.ms-excel": [".xls"],
        }}
        rules={existing ? undefined : { required: t("Select an XLSForm file.") }}
        description={t("Upload the .xls or .xlsx form used for this checklist.")}
        required={!existing}
      />
      <p className="text-muted-foreground text-sm">
        {t(
          "Checklist details are read from the XLSForm settings. Review them and fill in any missing values.",
        )}
      </p>
      <FieldSupport
        description={reading ? t("Reading XLSForm settings...") : undefined}
        error={metadataError}
      />
      <div className="space-y-1 rounded-xl border p-4">
        <label className="block">
          <input
            type="checkbox"
            {...form.register("is_test")}
            disabled={Boolean(existing && existing.collection.status !== "not_deployed")}
          />{" "}
          {t("Test checklist")}
        </label>
        <p className="text-muted-foreground text-sm">
          {t("Test checklists can be deleted by users with the delete test checklist permission.")}
        </p>
      </div>
      <fieldset className="space-y-3" disabled={reading || mutation.isPending}>
        <legend>{t("Evidence requirements")}</legend>
        <label className="block"><input type="checkbox" {...form.register("require_location")} /> {t("Require location evidence for approval")}</label>
        <label className="block"><input type="checkbox" {...form.register("require_photo")} /> {t("Require photo evidence for approval")}</label>
        <label className="block space-y-1"><span>{t("Minimum recorded duration (seconds)")}</span><input className="rounded border p-2" type="number" min="0" {...form.register("minimum_duration", { valueAsNumber: true })} /></label>
        <div className="form-grid">
          <FormInput
            form={form}
            name="name"
            label={t("Name")}
            rules={{ required: t("Required") }}
          />
          <FormInput
            form={form}
            name="code"
            label={t("Checklist code")}
            rules={{ required: t("Required") }}
            disabled={Boolean(existing && existing.collection.status !== "not_deployed")}
          />
        </div>
        <p className="text-muted-foreground text-sm">
          {t(
            "This code is the ODK form ID. Reuse an existing ID to update that form, or enter a new ID to create a new form.",
          )}
        </p>
      </fieldset>

      {existing?.xlsform ? (
        <a className="text-link" href={fileUrl(existing.xlsform)} target="_blank" rel="noreferrer">
          <FileSpreadsheet className="size-4" />
          {t("Current XLSForm")}
        </a>
      ) : null}

      <FieldSupport error={mutation.error ? errorMessage(mutation.error) : undefined} />
      <div className="form-actions">
        <DialogClose asChild>
          <CancelButton type="button" variant="secondary" disabled={mutation.isPending} />
        </DialogClose>
        <SaveButton disabled={mutation.isPending || reading} loading={mutation.isPending} />
      </div>
    </CustomForm>
  );
}
