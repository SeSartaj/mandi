import type { PropsWithChildren } from "react";
import { Keyboard, ScrollView, type ScrollViewProps, View } from "react-native";
import { cn } from "@/lib/utils";

export function KeyboardScrollView({ bottomOffset: _bottomOffset, enabled: _enabled, ...props }: ScrollViewProps & {
  bottomOffset?: number;
  enabled?: boolean;
}) {
  return <ScrollView {...props} />;
}

export function KeyboardScreen({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <View className={cn("flex-1", className)}>{children}</View>;
}

export async function dismissKeyboard() {
  Keyboard.dismiss();
}
