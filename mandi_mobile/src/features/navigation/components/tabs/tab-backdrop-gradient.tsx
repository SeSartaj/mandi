import { Platform, StyleSheet, View, type ViewStyle } from "react-native";
import Image from "@/components/ui/image";
import { useAppTheme } from "@/features/theme";

import { TAB_BAR } from "../../constants";

/** Ease the fade into the page, with low-alpha noise to break up Android banding. */
export function TabBackdropGradient() {
  const { colors } = useAppTheme();
  const stops = TAB_BAR.backdropStops.map(([position, alpha]) => {
    const opacity = Math.round(alpha * 255).toString(16).padStart(2, "0");
    return `${colors.background}${opacity} ${position}%`;
  });
  const gradient = `linear-gradient(to bottom, ${stops.join(", ")})`;
  const gradientStyle: ViewStyle & { backgroundImage?: string } = Platform.OS === "web"
    ? { backgroundImage: gradient }
    : { experimental_backgroundImage: gradient };

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { top: -TAB_BAR.backdropFadeExtension }]}
    >
      <View style={[StyleSheet.absoluteFill, gradientStyle, { opacity: TAB_BAR.backdropOpacity }]} />
      <Image
        accessible={false}
        source={require("@/assets/navigation/gradient-dither.png")}
        contentFit="fill"
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
