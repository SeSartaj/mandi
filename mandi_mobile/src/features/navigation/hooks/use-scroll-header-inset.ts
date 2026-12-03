import { useHeaderHeight } from "expo-router/react-navigation";
import { Platform } from "react-native";

/** iOS ScrollViews use automatic native insets; Android/web need explicit padding. */
export function useScrollHeaderInset(): number {
  const height = useHeaderHeight();
  return Platform.OS === "ios" ? 0 : height;
}
