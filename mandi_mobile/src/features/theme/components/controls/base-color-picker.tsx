import { RotateCcw } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ColorSlider } from "./color-slider";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import {
  clamp,
  hexToOklch,
  maxChromaFor,
  normalizeHex,
  normalizeHue,
  oklchToHex,
} from "../../lib/color-utils";
import { BASE_COLOR_PRESETS } from "../../lib/themes";

/**
 * The brightness track stops short of pure black and pure white: both collapse
 * every hue onto the same color and make a useless brand seed.
 */
const LIGHTNESS_MIN = 0.15;
const LIGHTNESS_MAX = 0.95;

const HUE_STOPS = 36;
const RAMP_STOPS = 16;

/** Hex codes read the same way in every locale. */
const LTR_TEXT = { writingDirection: "ltr" } as const;

/**
 * Editing model for the picker.
 *
 * Saturation is kept as a share of the chroma actually reachable at the current
 * lightness and hue, the way an HSB picker behaves. Storing the raw chroma
 * instead would make the slider dead over part of its travel, and holding hue
 * separately means a color does not lose its hue when dragged down to grey.
 */
interface PickerColor {
  hue: number;
  saturation: number;
  lightness: number;
}

function toHex({ hue, saturation, lightness }: PickerColor): string {
  return oklchToHex({
    l: lightness,
    c: saturation * maxChromaFor(lightness, hue),
    h: hue,
  });
}

function fromHex(hex: string): PickerColor {
  const { l, c, h } = hexToOklch(hex);
  const maxChroma = maxChromaFor(l, h);
  return {
    hue: h,
    saturation: maxChroma > 0 ? clamp(c / maxChroma, 0, 1) : 0,
    lightness: l,
  };
}

const lightnessToPosition = (lightness: number) =>
  clamp((lightness - LIGHTNESS_MIN) / (LIGHTNESS_MAX - LIGHTNESS_MIN), 0, 1);

const positionToLightness = (position: number) =>
  LIGHTNESS_MIN + position * (LIGHTNESS_MAX - LIGHTNESS_MIN);

interface BaseColorPickerProps {
  value: string;
  /** Fired continuously while dragging so the preview can follow. */
  onChange: (color: string) => void;
  /** Fired when the selection settles and should be applied to the app. */
  onCommit: (color: string) => void;
  onReset: () => void;
}

export function BaseColorPicker({
  value,
  onChange,
  onCommit,
  onReset,
}: BaseColorPickerProps) {
  const { t } = useTranslation();

  const [draft, setDraft] = useState<PickerColor>(() => fromHex(value));
  const [hexDraft, setHexDraft] = useState(value);
  const [hexError, setHexError] = useState(false);

  // Mirrored so the gesture callbacks below can stay referentially stable and
  // the pan responders are not rebuilt in the middle of a drag. Every writer
  // updates the ref, so it is never behind the rendered state.
  const draftRef = useRef(draft);

  const commitDraft = useCallback((next: PickerColor) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  useEffect(() => {
    if (toHex(draftRef.current) !== value) {
      const next = fromHex(value);
      draftRef.current = next;
      setDraft(next);
    }
    setHexDraft(value);
    setHexError(false);
  }, [value]);

  const apply = useCallback(
    (next: PickerColor, commit: boolean) => {
      commitDraft(next);
      const hex = toHex(next);
      onChange(hex);
      if (commit) onCommit(hex);
    },
    [commitDraft, onChange, onCommit],
  );

  const setHue = useCallback(
    (position: number, commit: boolean) =>
      apply({ ...draftRef.current, hue: normalizeHue(position * 360) }, commit),
    [apply],
  );

  const setSaturation = useCallback(
    (position: number, commit: boolean) =>
      apply({ ...draftRef.current, saturation: position }, commit),
    [apply],
  );

  const setLightness = useCallback(
    (position: number, commit: boolean) =>
      apply(
        { ...draftRef.current, lightness: positionToLightness(position) },
        commit,
      ),
    [apply],
  );

  const onHuePosition = useCallback((p: number) => setHue(p, false), [setHue]);
  const onHueCommit = useCallback((p: number) => setHue(p, true), [setHue]);
  const onSaturationPosition = useCallback(
    (p: number) => setSaturation(p, false),
    [setSaturation],
  );
  const onSaturationCommit = useCallback(
    (p: number) => setSaturation(p, true),
    [setSaturation],
  );
  const onLightnessPosition = useCallback(
    (p: number) => setLightness(p, false),
    [setLightness],
  );
  const onLightnessCommit = useCallback(
    (p: number) => setLightness(p, true),
    [setLightness],
  );

  const selectPreset = useCallback(
    (preset: string) => {
      commitDraft(fromHex(preset));
      onChange(preset);
      onCommit(preset);
    },
    [commitDraft, onChange, onCommit],
  );

  const handleHexChange = useCallback(
    (text: string) => {
      setHexDraft(text);
      const normalized = normalizeHex(text);
      if (!normalized) {
        // The previous valid color stays applied while the field is incomplete.
        setHexError(text.trim().length > 0);
        return;
      }
      setHexError(false);
      commitDraft(fromHex(normalized));
      onChange(normalized);
      onCommit(normalized);
    },
    [commitDraft, onChange, onCommit],
  );

  const currentHex = useMemo(() => toHex(draft), [draft]);
  const lightnessPosition = lightnessToPosition(draft.lightness);

  const hueGradient = useMemo(() => {
    // The hue ramp always reads as a full spectrum, even when the selected
    // color itself is desaturated, so the control stays legible.
    const lightness = clamp(draft.lightness, 0.45, 0.75);
    return Array.from({ length: HUE_STOPS }, (_, index) => {
      const hue = (index * 360) / (HUE_STOPS - 1);
      return oklchToHex({
        l: lightness,
        c: maxChromaFor(lightness, hue) * 0.9,
        h: hue,
      });
    });
  }, [draft.lightness]);

  const saturationGradient = useMemo(() => {
    const maxChroma = maxChromaFor(draft.lightness, draft.hue);
    return Array.from({ length: RAMP_STOPS }, (_, index) =>
      oklchToHex({
        l: draft.lightness,
        c: (index / (RAMP_STOPS - 1)) * maxChroma,
        h: draft.hue,
      }),
    );
  }, [draft.hue, draft.lightness]);

  const lightnessGradient = useMemo(
    () =>
      Array.from({ length: RAMP_STOPS }, (_, index) => {
        const lightness = positionToLightness(index / (RAMP_STOPS - 1));
        return oklchToHex({
          l: lightness,
          c: draft.saturation * maxChromaFor(lightness, draft.hue),
          h: draft.hue,
        });
      }),
    [draft.hue, draft.saturation],
  );

  const hueLabel = `${Math.round(draft.hue)}°`;
  const saturationLabel = `${Math.round(draft.saturation * 100)}%`;
  const lightnessLabel = `${Math.round(lightnessPosition * 100)}%`;

  return (
    <View className="gap-6">
      <View className="flex-row items-center gap-4">
        <View
          className="size-16 rounded-2xl border border-border"
          style={{ backgroundColor: currentHex }}
        />
        <View className="shrink gap-1">
          <Text className="text-sm font-medium text-muted-foreground">
            {t("settings.appearance.custom.baseColor")}
          </Text>
          {/* A hex code is not language text: pinning it to LTR keeps the
              leading "#" in front of the digits under an RTL layout. */}
          <Text
            className="text-lg font-bold uppercase text-card-foreground"
            style={LTR_TEXT}
          >
            {currentHex}
          </Text>
        </View>
        <View className="grow" />
        <Pressable
          accessibilityLabel={t("settings.appearance.custom.reset")}
          accessibilityRole="button"
          className="min-h-11 flex-row items-center gap-2 rounded-xl border border-border px-3 active:opacity-70"
          onPress={onReset}
        >
          <Icon as={RotateCcw} className="text-muted-foreground" size={16} />
          <Text className="text-sm font-medium text-muted-foreground">
            {t("settings.appearance.custom.reset")}
          </Text>
        </Pressable>
      </View>

      <View className="gap-3">
        <Text className="text-sm font-medium text-muted-foreground">
          {t("settings.appearance.custom.presets")}
        </Text>
        <View
          accessibilityLabel={t("settings.appearance.custom.presets")}
          accessibilityRole="radiogroup"
          className="flex-row flex-wrap gap-3"
        >
          {BASE_COLOR_PRESETS.map((preset) => {
            const selected = preset === currentHex;
            return (
              <Pressable
                accessibilityLabel={t("accessibility.selectBaseColor", {
                  color: preset,
                })}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, selected }}
                className={`size-11 items-center justify-center rounded-full border-2 active:opacity-70 ${
                  selected ? "border-ring" : "border-transparent"
                }`}
                key={preset}
                onPress={() => selectPreset(preset)}
              >
                {/* Selection is shown with a ring and a gap rather than an
                    overlaid glyph, which would need its own contrast pass
                    against an arbitrary swatch color. */}
                <View
                  className={
                    selected ? "size-7 rounded-full" : "size-9 rounded-full"
                  }
                  style={{ backgroundColor: preset }}
                />
              </Pressable>
            );
          })}
        </View>
      </View>

      <View className="gap-4">
        <ColorSlider
          accessibilityValueText={hueLabel}
          gradient={hueGradient}
          label={t("settings.appearance.custom.hue")}
          onCommit={onHueCommit}
          onPosition={onHuePosition}
          position={draft.hue / 360}
          step={10 / 360}
          thumbColor={currentHex}
          valueLabel={hueLabel}
        />
        <ColorSlider
          accessibilityValueText={saturationLabel}
          gradient={saturationGradient}
          label={t("settings.appearance.custom.saturation")}
          onCommit={onSaturationCommit}
          onPosition={onSaturationPosition}
          position={draft.saturation}
          step={0.05}
          thumbColor={currentHex}
          valueLabel={saturationLabel}
        />
        <ColorSlider
          accessibilityValueText={lightnessLabel}
          gradient={lightnessGradient}
          label={t("settings.appearance.custom.brightness")}
          onCommit={onLightnessCommit}
          onPosition={onLightnessPosition}
          position={lightnessPosition}
          step={0.05}
          thumbColor={currentHex}
          valueLabel={lightnessLabel}
        />
      </View>

      <View className="gap-2">
        <Text className="text-sm font-medium text-muted-foreground">
          {t("settings.appearance.custom.hexLabel")}
        </Text>
        <Input
          accessibilityHint={
            hexError ? t("settings.appearance.custom.invalidHex") : undefined
          }
          accessibilityLabel={t("settings.appearance.custom.hexLabel")}
          autoCapitalize="characters"
          autoCorrect={false}
          className={`h-12 uppercase ${hexError ? "border-destructive" : ""}`}
          maxLength={7}
          onChangeText={handleHexChange}
          placeholder={t("settings.appearance.custom.hexPlaceholder")}
          style={LTR_TEXT}
          value={hexDraft}
        />
        {hexError ? (
          <Text className="text-sm text-destructive">
            {t("settings.appearance.custom.invalidHex")}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
