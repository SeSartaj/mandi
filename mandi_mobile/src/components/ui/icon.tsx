import { TextClassContext } from "@/components/ui/text";
import { useLayoutDirection } from "@/i18n/lib/direction";
import { cn } from "@/lib/utils";
import type { LucideIcon, LucideProps } from "lucide-react-native";
import { styled } from "nativewind";
import * as React from "react";
import { View } from "react-native";

type IconProps = LucideProps & {
  as: LucideIcon;
  className?: string;
  directional?: boolean;
};

function IconImpl({
  as: IconComponent,
  ...props
}: IconProps) {
  return <IconComponent {...props} />;
}

const StyledIcon = styled(IconImpl, {
  className: "style",
});

/**
 * Mirror transform for directional icons (arrows, chevrons) in RTL layouts.
 *
 * This is applied on a wrapping `View` rather than on the icon's own `style`
 * prop: the icon's `style` prop is also the NativeWind `className` target, and
 * merging an inline `transform` into it makes the compiler drop the class-based
 * `color` (the `text-*` utility), leaving the SVG at its default stroke color
 * and effectively invisible on tinted buttons.
 */
function useDirectionalStyle(directional: boolean) {
  const isRTL = useLayoutDirection() === "rtl";
  return directional && isRTL ? MIRROR_STYLE : undefined;
}

const MIRROR_STYLE = { transform: [{ scaleX: -1 }] } as const;

function Icon({
  as: IconComponent,
  className,
  directional = false,
  size = 14,
  style,
  ...props
}: IconProps) {
  const textClass = React.useContext(TextClassContext);
  const directionalStyle = useDirectionalStyle(directional);

  const icon = (
    <StyledIcon
      as={IconComponent}
      className={cn(
        "text-foreground",
        textClass,
        className,
      )}
      size={size}
      style={style}
      {...props}
    />
  );

  if (!directionalStyle) {
    return icon;
  }

  return <View style={directionalStyle}>{icon}</View>;
}

export { Icon };
export type { IconProps };
