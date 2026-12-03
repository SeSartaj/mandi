import type { PressableProps } from "react-native";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type OnboardingButtonVariant = "primary" | "secondary" | "ghost";

/** Maps the onboarding naming onto the shared `Button` variants. */
const VARIANT_MAP = {
  primary: "default",
  secondary: "secondary",
  ghost: "ghost",
} as const;

const LABEL_CLASSES: Record<OnboardingButtonVariant, string | undefined> = {
  primary: undefined,
  secondary: undefined,
  ghost: "text-muted-foreground",
};

/**
 * Onboarding's large action button, layered on the shared `Button`. It keeps
 * the feature's sizing and typography while inheriting the shared variants,
 * pressed states, and the `TextClassContext` label colors. The icon and label
 * stay grouped and are centered together; when no icon is rendered, the label
 * centers on its own.
 */
export function OnboardingButton({
  variant = "primary",
  className,
  labelClassName,
  label,
  children,
  iconPosition = "trailing",
  ...props
}: Omit<PressableProps, "children"> & {
  variant?: OnboardingButtonVariant;
  label: string;
  labelClassName?: string;
  /** Where `children` (usually an icon) sit relative to the label. */
  iconPosition?: "leading" | "trailing";
  children?: React.ReactNode;
}) {
  return (
    <Button
      accessibilityRole="button"
      className={cn("min-h-14 gap-2 rounded-2xl px-5", className)}
      variant={VARIANT_MAP[variant]}
      {...props}
    >
      {iconPosition === "leading" ? children : null}
      <Text
        className={cn(
          "text-base font-semibold",
          LABEL_CLASSES[variant],
          labelClassName,
        )}
      >
        {label}
      </Text>
      {iconPosition === "trailing" ? children : null}
    </Button>
  );
}
