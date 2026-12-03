import { ActivityIndicator, View } from "react-native";

import { useAppTheme } from "@/features/theme";

export function AppLoadingScreen() {
  const { colors } = useAppTheme();

  return (
    <View
      accessibilityRole="progressbar"
      className="flex-1 items-center justify-center bg-background"
    >
      {/* ActivityIndicator tints through a prop rather than a style, so the
          resolved palette is read from the theme context. */}
      <ActivityIndicator color={colors.primary} size="large" />
    </View>
  );
}
