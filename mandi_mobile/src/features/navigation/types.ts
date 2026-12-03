import type { ComponentProps } from "react";
import type { Tabs } from "expo-router";
import type { BlurViewProps } from "expo-blur";

export type TabBlurTarget = NonNullable<BlurViewProps["blurTarget"]>;

type RouterTabBarProps = Parameters<
  NonNullable<ComponentProps<typeof Tabs>["tabBar"]>
>[0];

export interface TabEventEmitter {
  emit(event: { type: "tabPress"; target: string; canPreventDefault: true }): unknown;
  emit(event: { type: "tabLongPress"; target: string }): unknown;
}

/** SDK 58 split the legacy navigation object into an emitter and tab callback. */
export type TabEventApi = {
  navigation: TabEventEmitter & { navigate(name: string, params?: object): void };
} | {
  emitter: TabEventEmitter;
  navigateToTab(key: string): void;
};

export type FloatingTabBarProps = Omit<RouterTabBarProps, "navigation" | "emitter" | "navigateToTab"> & TabEventApi;
