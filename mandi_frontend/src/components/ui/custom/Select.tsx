import { useMemo, useState, type ReactNode } from "react";
import type { FieldValues, Path, PathValue, RegisterOptions, UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";

import {
  CustomSearchSelector,
  SimpleSearchSelector,
  type AsyncSearchProps,
  type CustomSearchSelectorOption,
  type CustomSearchSelectorProps,
  type SharedProps,
  type SelectedOptionPayload,
  type SimpleSearchSelectorProps,
} from "@/components/ui/custom/CustomSearchSelector";
import { cn } from "@/lib/utils";
import type { ClearFieldItem } from "@/utils/form-utils";

type Scalar = string | number;

export interface SelectOption extends Omit<CustomSearchSelectorOption, "value"> {
  value: Scalar;
}

export type SelectMode = "single" | "multiple";

type ModeValue<M extends SelectMode> = M extends "multiple" ? Scalar[] : Scalar;

/**
 * The one select component.
 * - mode: "single" (default) or "multiple"
 * - data: static `options`, or async `endpoint` + `queryKey` + `mapDataToOptions`
 * - state: standalone (`value`/`defaultValue`/`onChange`) or react-hook-form (`form` + `name`)
 * - `label` renders a visible label; without it the control is bare (use `placeholder`/`ariaLabel`)
 */
export type SelectProps<
  M extends SelectMode = "single",
  TFieldValues extends FieldValues = FieldValues,
  TData = unknown,
> = Omit<SharedProps, "multichoice" | "keepSelectedOnSearch"> &
  Partial<Omit<AsyncSearchProps<TData>, "items">> & {
    mode?: M;
    options?: SelectOption[];
    /** Wrapper width class for standalone use. Default `w-45`. */
    width?: string;
    className?: string;
    busy?: boolean;
    error?: string;
    value?: ModeValue<M> | null;
    defaultValue?: ModeValue<M>;
    onChange?: (value: ModeValue<M>) => void;
    onValueChange?: (value: string | string[], selected: SelectedOptionPayload) => void;
    form?: UseFormReturn<TFieldValues>;
    name?: Path<TFieldValues>;
    rules?: RegisterOptions<TFieldValues, Path<TFieldValues>>;
    clearFieldsOnChange?: ClearFieldItem<TFieldValues>[];
    defaultClearValue?: PathValue<TFieldValues, Path<TFieldValues>> | string | null;
  };

const toStrings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : value == null || value === "" ? [] : [value]).map(String);

export function Select<
  M extends SelectMode = "single",
  TFieldValues extends FieldValues = FieldValues,
  TData = unknown,
>(props: SelectProps<M, TFieldValues, TData>) {
  const {
    mode,
    options,
    width,
    className,
    busy,
    value,
    defaultValue,
    onChange,
    form,
    name,
    clearable = false,
    placeholder,
    ariaLabel,
    ...rest
  } = props;
  const { t } = useTranslation();
  const multiple = mode === "multiple";
  const [inner, setInner] = useState<unknown>(defaultValue);
  const items = useMemo(
    () => options?.map((option) => ({ ...option, value: String(option.value) })),
    [options],
  );
  const originals = useMemo(
    () => new Map(options?.map((option) => [String(option.value), option.value])),
    [options],
  );
  const restore = (next: string) => originals.get(next) ?? next;

  const shared = {
    ...rest,
    clearable,
    placeholder: placeholder ?? t("Select"),
    ariaLabel: ariaLabel ?? (typeof placeholder === "string" ? placeholder : undefined),
    "aria-busy": busy,
    multichoice: multiple,
    keepSelectedOnSearch: multiple,
    ...(items ? { items } : {}),
  };

  if (form && name) {
    return (
      <CustomSearchSelector
        {...(shared as unknown as CustomSearchSelectorProps<TFieldValues, TData>)}
        form={form}
        name={name}
        containerClassName={cn(rest.containerClassName, className)}
      />
    );
  }

  const current = value !== undefined ? value : inner;
  const selector = (
    <SimpleSearchSelector
      {...(shared as unknown as SimpleSearchSelectorProps<TData>)}
      value={multiple ? toStrings(current) : (toStrings(current)[0] ?? "")}
      onChange={(next) => {
        const result = Array.isArray(next) ? next.map(restore) : next === "" ? "" : restore(next);
        if (value === undefined) setInner(result);
        onChange?.(result as ModeValue<M>);
      }}
    />
  );
  return <div className={cn(width ?? "w-45", className)}>{selector as ReactNode}</div>;
}

export default Select;
