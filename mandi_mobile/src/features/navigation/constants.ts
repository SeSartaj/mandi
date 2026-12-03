/** Shared order and labels keep the native and custom tab bars in sync. */
export const APP_TABS = [
  {
    name: "(home)",
    labelKey: "navigation.establishments",
    icon: "establishments",
    sf: { default: "building.2", selected: "building.2.fill" },
  },
  {
    name: "(inspections)",
    labelKey: "navigation.inspections",
    icon: "inspections",
    sf: { default: "list.clipboard", selected: "list.clipboard.fill" },
  },
  {
    name: "(settings)",
    labelKey: "navigation.settings",
    icon: "settings",
    sf: { default: "gearshape", selected: "gearshape.fill" },
  },
] as const;

export const NAVIGATION_MATERIAL = {
  lightBackground: "#ffffff",
  lightBackgroundOpacity: 0.35,
  blurIntensity: 70,
  headerShadow: { offsetX: 0, offsetY: 3, blurRadius: 10 },
} as const;

/** Measurements from the Android Figma capsule; touch targets can grow with text. */
export const TAB_BAR = {
  ...NAVIGATION_MATERIAL,
  padding: 4,
  radius: 28,
  itemRadius: 24,
  itemMinHeight: 48,
  itemMinWidth: 72,
  iconSize: 24,
  labelSize: 11,
  labelLineHeight: 14,
  labelTracking: 0.44,
  maxSideInset: 42,
  minSideInset: 12,
  maxWidth: 420,
  selectionDuration: 150,
  selectionOpacity: 0.15,
  selectionBlurIntensity: 35,
  backdropOpacity: 1,
  backdropFadeExtension: 32,
  backdropStops: [
    [0, 0], [12.5, 0.043], [25, 0.156], [37.5, 0.316], [50, 0.5],
    [62.5, 0.684], [75, 0.844], [87.5, 0.957], [100, 1],
  ],
  shadow: { offsetX: 0, offsetY: 1, blurRadius: 3 },
} as const;

export type AppTab = (typeof APP_TABS)[number];
export type TabLabelKey = AppTab["labelKey"];
