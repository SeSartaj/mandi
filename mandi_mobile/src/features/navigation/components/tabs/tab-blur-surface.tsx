import { BlurView } from "expo-blur";
import { StyleSheet } from "react-native";

import { useAppTheme } from "@/features/theme";
import type { TabBlurTarget } from "../../types";

export function TabBlurSurface({ target, radius, intensity }: {
  target?: TabBlurTarget;
  radius: number;
  intensity: number;
}) {
  const { resolvedMode } = useAppTheme();

  return (
    <BlurView
      pointerEvents="none"
      blurTarget={target}
      blurMethod="dimezisBlurViewSdk31Plus"
      intensity={intensity}
      tint={resolvedMode === "dark" ? "systemThinMaterialDark" : "light"}
      style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}
    />
  );
}
