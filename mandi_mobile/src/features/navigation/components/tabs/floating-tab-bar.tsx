import { useEffect, useRef, useState } from "react";
import {
  Pressable,
  View,
  useWindowDimensions,
  type LayoutRectangle,
} from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/features/theme";
import { useLayoutDirection } from "@/i18n/lib/direction";

import { APP_TABS, TAB_BAR } from "../../constants";
import type { FloatingTabBarProps, TabBlurTarget } from "../../types";
import { getTabEmitter, pressTab } from "../../lib/tab-events";
import { useKeyboardVisible } from "../../hooks/use-keyboard-visible";
import { TabIcon } from "./tab-icon";
import { TabBlurSurface } from "./tab-blur-surface";
import { TabBackdropGradient } from "./tab-backdrop-gradient";

const SELECTION_TIMING = {
  duration: TAB_BAR.selectionDuration,
  easing: Easing.bezier(0.23, 1, 0.32, 1),
  reduceMotion: ReduceMotion.System,
};

export function FloatingTabBar(props: FloatingTabBarProps & {
  blurTarget?: TabBlurTarget;
  onHeightChange?: (height: number) => void;
}) {
  const { state, descriptors, blurTarget, onHeightChange } = props;
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const direction = useLayoutDirection();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const keyboardVisible = useKeyboardVisible();
  const [layouts, setLayouts] = useState<Record<string, LayoutRectangle>>({});
  const [rowWidth, setRowWidth] = useState(0);
  const measured = useRef(false);
  const x = useSharedValue(0);
  const selectionWidth = useSharedValue(0);
  const activeKey = state.routes[state.index].key;
  const activeLayout = layouts[activeKey];

  useEffect(() => {
    if (!activeLayout || rowWidth === 0) return;
    // Anchor to logical start so native left/right swapping cannot mirror twice.
    const offset = direction === "rtl"
      ? activeLayout.x + activeLayout.width - rowWidth
      : activeLayout.x;
    if (!measured.current) {
      x.set(offset);
      selectionWidth.set(activeLayout.width);
      measured.current = true;
      return;
    }
    x.set(withTiming(offset, SELECTION_TIMING));
    selectionWidth.set(activeLayout.width);
  }, [activeLayout, direction, rowWidth, selectionWidth, x]);

  const selectionStyle = useAnimatedStyle(() => ({
    width: selectionWidth.get(),
    transform: [{ translateX: x.get() }],
  }));

  if (keyboardVisible) return null;

  const sideInset = Math.min(TAB_BAR.maxSideInset, Math.max(
    TAB_BAR.minSideInset,
    (width - TAB_BAR.itemMinWidth * APP_TABS.length - TAB_BAR.padding * 2) / 2,
  ));

  return (
    <View
      className="absolute inset-x-0 bottom-0 items-center pt-2"
      onLayout={(event) => onHeightChange?.(event.nativeEvent.layout.height)}
      style={{ paddingBottom: insets.bottom + 8, paddingHorizontal: sideInset }}
    >
      <TabBackdropGradient />
      <View
        className="w-full"
        style={{
          maxWidth: TAB_BAR.maxWidth,
          borderRadius: TAB_BAR.radius,
          padding: TAB_BAR.padding,
          boxShadow: [{ ...TAB_BAR.shadow, color: `${colors.overlay}26` }],
        }}
      >
        <TabBlurSurface target={blurTarget} radius={TAB_BAR.radius} intensity={TAB_BAR.blurIntensity} />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            borderRadius: TAB_BAR.radius,
            backgroundColor: colors.background,
            opacity: TAB_BAR.lightBackgroundOpacity,
          }}
        />
        <View
          className="flex-row"
          onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
          role="tablist"
          style={{ direction }}
        >
          <Animated.View
            pointerEvents="none"
            style={[{
              position: "absolute",
              top: 0,
              bottom: 0,
              start: 0,
              borderRadius: TAB_BAR.itemRadius,
              overflow: "hidden",
            }, selectionStyle]}
          >
            <TabBlurSurface target={blurTarget} radius={TAB_BAR.itemRadius} intensity={TAB_BAR.selectionBlurIntensity} />
            <View className="absolute inset-0" style={{ backgroundColor: colors.primary, opacity: TAB_BAR.selectionOpacity }} />
          </Animated.View>
          {state.routes.map((route, index) => {
            const tab = APP_TABS.find((item) => item.name === route.name);
            if (!tab) return null;
            const focused = state.index === index;
            const { options } = descriptors[route.key];
            const label = t(tab.labelKey);

            return (
              <Pressable
                accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
                accessibilityRole="tab"
                accessibilityState={{ selected: focused }}
                className="flex-1 items-center justify-center gap-px px-1 py-1 active:opacity-70"
                key={route.key}
                onLayout={(event) => {
                  const layout = event.nativeEvent.layout;
                  setLayouts((current) => {
                    const previous = current[route.key];
                    if (previous?.x === layout.x && previous.width === layout.width && previous.height === layout.height) return current;
                    return { ...current, [route.key]: layout };
                  });
                }}
                onLongPress={() => getTabEmitter(props).emit({ type: "tabLongPress", target: route.key })}
                onPress={() => pressTab(props, route, focused)}
                style={{ minHeight: TAB_BAR.itemMinHeight, borderRadius: TAB_BAR.itemRadius }}
                testID={`tab-${tab.icon}`}
              >
                <TabIcon name={tab.icon} color={focused ? colors.primary : colors.foreground} selected={focused} />
                <Text
                  className={focused ? "text-center font-bold text-primary" : "text-center font-medium text-foreground"}
                  style={{
                    fontSize: TAB_BAR.labelSize,
                    lineHeight: TAB_BAR.labelLineHeight,
                    letterSpacing: TAB_BAR.labelTracking,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
