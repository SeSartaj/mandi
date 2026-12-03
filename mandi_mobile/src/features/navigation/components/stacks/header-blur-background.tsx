import { StyleSheet, View } from "react-native";

import { useAppTheme } from "@/features/theme";

import { NAVIGATION_MATERIAL } from "../../constants";
import type { TabBlurTarget } from "../../types";
import { TabBlurSurface } from "../tabs/tab-blur-surface";

export function HeaderBlurBackground({ target, ready }: { target: TabBlurTarget; ready: boolean }) {
  const { colors, resolvedMode } = useAppTheme();

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, {
        boxShadow: [{ ...NAVIGATION_MATERIAL.headerShadow, color: `${colors.overlay}24` }],
      }]}
    >
      {ready ? (
        <TabBlurSurface target={target} radius={0} intensity={NAVIGATION_MATERIAL.blurIntensity} />
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]} />
      )}
      {resolvedMode === "light" ? (
        <View style={[StyleSheet.absoluteFill, {
          backgroundColor: NAVIGATION_MATERIAL.lightBackground,
          opacity: NAVIGATION_MATERIAL.lightBackgroundOpacity,
        }]} />
      ) : null}
    </View>
  );
}
