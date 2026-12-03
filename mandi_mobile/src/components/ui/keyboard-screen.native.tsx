import { styled } from "nativewind";
import type { ComponentType, PropsWithChildren } from "react";
import { Keyboard, type ViewStyle } from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewProps,
  KeyboardController,
  KeyboardProvider,
} from "react-native-keyboard-controller";

import { cn } from "@/lib/utils";

const StyledKeyboardAvoidingView = styled(KeyboardAvoidingView, { className: "style" });

type KeyboardScrollProps = PropsWithChildren<Pick<KeyboardAwareScrollViewProps,
  "bottomOffset" | "enabled" | "contentInsetAdjustmentBehavior" | "keyboardShouldPersistTaps" | "nestedScrollEnabled"
> & { style?: ViewStyle; contentContainerStyle?: ViewStyle }>;

const NativeKeyboardScrollView: ComponentType<KeyboardScrollProps> = KeyboardAwareScrollView;

export const KeyboardScrollView = styled(NativeKeyboardScrollView, {
  className: "style",
  contentContainerClassName: "contentContainerStyle",
});

export function KeyboardScreen({ children, className }: PropsWithChildren<{ className?: string }>) {
  return (
    <KeyboardProvider>
      <StyledKeyboardAvoidingView behavior="padding" className={cn("flex-1", className)}>
        {children}
      </StyledKeyboardAvoidingView>
    </KeyboardProvider>
  );
}

export function dismissKeyboard() {
  return KeyboardController.dismiss().catch(() => Keyboard.dismiss());
}
