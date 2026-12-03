import { BottomSheet, RNHostView, type BottomSheetProps } from "@expo/ui";
import { imePadding } from "@expo/ui/jetpack-compose/modifiers";
import type { PropsWithChildren } from "react";
import { Platform, View } from "react-native";

import { useAppTheme } from "@/features/theme";
import { useLayoutDirection } from "@/i18n/lib/direction";

type DraggableBottomSheetProps = PropsWithChildren<Pick<
  BottomSheetProps,
  "isPresented" | "onDismiss" | "snapPoints" | "testID"
> & { avoidKeyboard?: boolean }>;

const SNAP_POINTS: NonNullable<BottomSheetProps["snapPoints"]> = ["half", "full"];
const KEYBOARD_SNAP_POINTS: NonNullable<BottomSheetProps["snapPoints"]> = ["full"];
const ANDROID_KEYBOARD_MODIFIERS = Platform.OS === "android" ? [imePadding()] : undefined;

export function DraggableBottomSheet({
  children,
  isPresented,
  onDismiss,
  snapPoints,
  testID,
  avoidKeyboard = false,
}: DraggableBottomSheetProps) {
  const { colors } = useAppTheme();
  const direction = useLayoutDirection();

  return (
    <BottomSheet
      containerColor={colors.card}
      contentPadding={0}
      isPresented={isPresented}
      // Compose presents the sheet in its own window, so apply its IME insets there.
      modifiers={avoidKeyboard ? ANDROID_KEYBOARD_MODIFIERS : undefined}
      onDismiss={onDismiss}
      showDragIndicator
      snapPoints={snapPoints ?? (avoidKeyboard ? KEYBOARD_SNAP_POINTS : SNAP_POINTS)}
      testID={testID}
    >
      <RNHostView>
        <View className="flex-1 bg-card" style={{ direction }} accessibilityViewIsModal>
          {children}
        </View>
      </RNHostView>
    </BottomSheet>
  );
}
