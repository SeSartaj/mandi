import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, PanResponder, View } from "react-native";

import { Text } from "@/components/ui/text";
import { clamp } from "../../lib/color-utils";

const THUMB_SIZE = 26;
const TRACK_HEIGHT = 20;

/** Numeric readouts keep their sign and unit in place in every locale. */
const LTR_TEXT = { writingDirection: "ltr" } as const;

interface ColorSliderProps {
  label: string;
  /** Formatted current value shown next to the label, e.g. "220°" or "68%". */
  valueLabel: string;
  /** Position along the track, 0 to 1. */
  position: number;
  /** Colors painted across the track, left to right. */
  gradient: readonly string[];
  /** Fill of the drag handle, normally the color being edited. */
  thumbColor: string;
  /** Fired continuously while dragging. */
  onPosition: (position: number) => void;
  /** Fired once the gesture settles. */
  onCommit: (position: number) => void;
  /** Step used by screen-reader increment and decrement actions. */
  step?: number;
  accessibilityValueText: string;
}

/**
 * A gradient track with a draggable handle, shared by the hue, saturation and
 * brightness controls.
 *
 * The track is laid out left to right in every locale: a color ramp describes
 * the color wheel, not the reading direction, so mirroring it in RTL would make
 * the control harder to reason about rather than easier.
 */
export function ColorSlider({
  label,
  valueLabel,
  position,
  gradient,
  thumbColor,
  onPosition,
  onCommit,
  step = 0.02,
  accessibilityValueText,
}: ColorSliderProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const trackWidthRef = useRef(0);
  const gestureStartX = useRef(0);
  // Lets the gesture callbacks read the current position without being
  // rebuilt on every render, which would swap handlers mid-drag.
  const latestPosition = useRef(position);

  useEffect(() => {
    latestPosition.current = position;
  }, [position]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    trackWidthRef.current = width;
    setTrackWidth(width);
  }, []);

  const positionFromX = useCallback((x: number) => {
    const width = trackWidthRef.current;
    if (width <= 0) return null;
    return clamp(x / width, 0, 1);
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event) => {
          gestureStartX.current = event.nativeEvent.locationX;
          const next = positionFromX(gestureStartX.current);
          if (next === null) return;
          latestPosition.current = next;
          onPosition(next);
        },
        // `dx` is measured from the grant point, which stays correct even when
        // a platform reports `locationX` against a child view.
        onPanResponderMove: (_event, gesture) => {
          const next = positionFromX(gestureStartX.current + gesture.dx);
          if (next === null) return;
          latestPosition.current = next;
          onPosition(next);
        },
        onPanResponderRelease: (_event, gesture) => {
          const next = positionFromX(gestureStartX.current + gesture.dx);
          onCommit(next ?? latestPosition.current);
        },
        onPanResponderTerminate: () => {
          onCommit(latestPosition.current);
        },
      }),
    [onCommit, onPosition, positionFromX],
  );

  const nudge = useCallback(
    (delta: number) => {
      onCommit(clamp(latestPosition.current + delta, 0, 1));
    },
    [onCommit],
  );

  const thumbOffset = clamp(
    position * trackWidth - THUMB_SIZE / 2,
    0,
    Math.max(trackWidth - THUMB_SIZE, 0),
  );

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="shrink text-sm font-medium text-muted-foreground">
          {label}
        </Text>
        <Text className="text-sm font-semibold text-foreground" style={LTR_TEXT}>
          {valueLabel}
        </Text>
      </View>

      <View
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        accessibilityLabel={label}
        accessibilityRole="adjustable"
        accessibilityValue={{ text: accessibilityValueText }}
        className="h-11 justify-center"
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "increment") nudge(step);
          if (event.nativeEvent.actionName === "decrement") nudge(-step);
        }}
        onLayout={handleLayout}
        style={{ direction: "ltr" }}
        {...panResponder.panHandlers}
      >
        <View
          className="flex-row overflow-hidden rounded-full border border-border"
          pointerEvents="none"
          style={{ height: TRACK_HEIGHT }}
        >
          {gradient.map((stop, index) => (
            <View
              className="flex-1"
              key={index}
              style={{ backgroundColor: stop }}
            />
          ))}
        </View>

        <View
          className="absolute rounded-full border-4 border-background shadow-md shadow-black/20"
          pointerEvents="none"
          style={{
            backgroundColor: thumbColor,
            height: THUMB_SIZE,
            left: 0,
            transform: [{ translateX: thumbOffset }],
            width: THUMB_SIZE,
          }}
        />
      </View>
    </View>
  );
}
