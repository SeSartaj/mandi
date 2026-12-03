import { memo } from "react";
import { PixelRatio, StyleSheet, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";

import { AFDA_LOGO } from "../../lib/afda-logo.generated";
import { createLogoLayout } from "../../lib/layout";
import { trackProgress } from "../../lib/timeline";
import type { SplashAppearance } from "../../types";
import {
  FadedLayer,
  HaloLayer,
  LetteringLayer,
  RevealedLayer,
} from "./artwork-layers";
import { GemLayer } from "./gem-layer";
import { GlassHighlight } from "./glass-highlight";
import { WheatSideLayers } from "./wheat-layers";

// Lifted out so the worklet closes over these few values, never the artwork.
const SETTLE_TRACK = AFDA_LOGO.settle.track;
const SETTLE_FROM_SCALE = AFDA_LOGO.settle.fromScale;

interface AfdaAnimatedLogoProps {
  /** Requested width in density-independent pixels. */
  width: number;
  /** Position on the entrance timeline, in milliseconds. */
  clock: SharedValue<number>;
  /** Phase, from 0 to 1, of the looping glass highlight. */
  beam: SharedValue<number>;
  /** Opacity of the emblem; only reduced motion animates it. */
  reveal: SharedValue<number>;
  /** Render the travelling highlight. Off under reduced motion. */
  highlight: boolean;
  /** The background the logo is standing on. */
  appearance: SplashAppearance;
  /** How dark that background currently is, from 0 (light) to 1 (dark). */
  darkness: SharedValue<number>;
}

/**
 * `assets/icons/afda-logo-animated.svg`, replayed with Reanimated.
 *
 * The SVG animates itself with CSS keyframes, which `react-native-svg` does
 * not run. Here every element of the source is a layer driven from one clock,
 * using the artwork, timings and curves compiled out of the file itself, so
 * the result is the same animation rather than a redrawing of it.
 *
 * Wherever the source animates opacity or a transform, the layer is a view and
 * the frame is pure compositing. Only the reveals that draw a mask (the text,
 * the ribbon, the two wipes) repaint, and those layers are cropped to their
 * artwork to keep the repaint small.
 *
 * The component only renders a point in time; whoever owns `clock` and `beam`
 * decides when the animation runs.
 */
export const AfdaAnimatedLogo = memo(function AfdaAnimatedLogo({
  width,
  clock,
  beam,
  reveal,
  highlight,
  appearance,
  darkness,
}: AfdaAnimatedLogoProps) {
  const layout = createLogoLayout(width, PixelRatio.get(), AFDA_LOGO.viewBox);
  const { unit } = layout;
  const [originX, originY] = AFDA_LOGO.settle.origin;

  // The emblem eases the last one percent into place as the entrance closes.
  const emblemStyle = useAnimatedStyle(() => ({
    opacity: reveal.get(),
    transform: [
      {
        scale:
          SETTLE_FROM_SCALE +
          (1 - SETTLE_FROM_SCALE) * trackProgress(clock.get(), SETTLE_TRACK),
      },
    ],
  }));

  return (
    // Layers are placed with physical `left` offsets; pinning the direction
    // keeps a right-to-left locale from mirroring them.
    <View
      style={{ width: layout.width, height: layout.height, direction: "ltr" }}
    >
      <HaloLayer clock={clock} darkness={darkness} layout={layout} />

      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { transformOrigin: [originX * unit, originY * unit, 0] },
          emblemStyle,
        ]}
      >
        <RevealedLayer clock={clock} layer={AFDA_LOGO.ribbon} layout={layout} />

        {AFDA_LOGO.wheat.sides.map((side) => (
          <WheatSideLayers
            key={side.gradient.id}
            clock={clock}
            layout={layout}
            side={side}
          />
        ))}
        <FadedLayer
          clock={clock}
          layer={AFDA_LOGO.wheat.whole}
          layout={layout}
        />
        <FadedLayer
          clock={clock}
          layer={AFDA_LOGO.wheat.glass}
          layout={layout}
        />

        {AFDA_LOGO.gems.map((gem) => (
          <GemLayer
            key={gem.wipe.maskId}
            clock={clock}
            gem={gem}
            layout={layout}
          />
        ))}

        {AFDA_LOGO.texts.map((text) => (
          <RevealedLayer
            key={text.reveal.maskId}
            clock={clock}
            layer={text}
            layout={layout}
          />
        ))}
        <LetteringLayer clock={clock} layout={layout} />
        <RevealedLayer
          clock={clock}
          layer={AFDA_LOGO.ribbonText}
          layout={layout}
        />

        {highlight ? (
          <GlassHighlight
            appearance={appearance}
            beam={beam}
            clock={clock}
            layout={layout}
          />
        ) : null}
      </Animated.View>
    </View>
  );
});
