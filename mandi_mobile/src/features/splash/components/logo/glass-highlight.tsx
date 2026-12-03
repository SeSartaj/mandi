import { View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";
import Svg, { Defs, G, Mask, Path, Rect } from "react-native-svg";

import { GLASS_COVER_FADE_MS, LIGHT_BACKGROUND } from "../../constants";
import { AFDA_LOGO } from "../../lib/afda-logo.generated";
import type { LogoLayout } from "../../lib/layout";
import { beamSweep, trackProgress } from "../../lib/timeline";
import type { GradientDef, PaintOp, SplashAppearance } from "../../types";
import { GradientDefs, LayerSvg, Paints } from "./svg-primitives";

const {
  viewBox: VIEW_BOX,
  glass: GLASS,
  background: DARK_BACKGROUND,
} = AFDA_LOGO;

// Lifted out so worklets close over these few values, never the artwork.
const REFLECT_TRACK = GLASS.reflect;
const SWEEP_FRACTION = GLASS.beam.sweepFraction;
const COVER_FADE_START = AFDA_LOGO.artworkCompleteAt;
const COVER_OPAQUE_AT = COVER_FADE_START + GLASS_COVER_FADE_MS;

/** Overdraw past the artboard so pixel snapping never exposes an edge. */
const BLEED = 8;
const COVER_MASK_ID = "glass-outside";

/** Every paint of the finished logo, bottom to top. */
const FINISHED_PAINTS: readonly PaintOp[] = [
  ...AFDA_LOGO.ribbon.art.paints,
  ...AFDA_LOGO.wheat.whole.art.paints,
  ...AFDA_LOGO.wheat.glass.art.paints,
  ...AFDA_LOGO.gems.flatMap((gem) => [...gem.art.paints, ...gem.glass.paints]),
  ...AFDA_LOGO.texts.flatMap((text) => text.art.paints),
  ...AFDA_LOGO.lettering.letters.flatMap((letter) => letter.art.paints),
  ...AFDA_LOGO.ribbonText.art.paints,
];

const FINISHED_GRADIENTS: readonly GradientDef[] = [
  ...new Set([
    AFDA_LOGO.halo.gradient,
    ...AFDA_LOGO.ribbon.art.gradients,
    ...AFDA_LOGO.wheat.whole.art.gradients,
    ...AFDA_LOGO.gems.flatMap((gem) => gem.art.gradients),
    ...AFDA_LOGO.texts.flatMap((text) => text.art.gradients),
    ...AFDA_LOGO.lettering.letters.flatMap((letter) => letter.art.gradients),
    ...AFDA_LOGO.ribbonText.art.gradients,
  ]),
];

function Band() {
  return (
    <Svg height="100%" preserveAspectRatio="none" viewBox="0 0 1 1" width="100%">
      <Defs>
        <GradientDefs gradients={[GLASS.shine]} />
      </Defs>
      <Rect fill={`url(#${GLASS.shine.id})`} height={1} width={1} />
    </Svg>
  );
}

/**
 * The band of light that sweeps across the glass: once to close the entrance,
 * then on a loop for as long as the app needs.
 *
 * In the source this is a gradient rectangle translated behind a clip path
 * made of every shape in the logo. Animating that inside an `<Svg>` would
 * re-rasterize the whole clip on every frame, forever, which is the one thing
 * a loop that has to stay smooth while the app boots cannot afford.
 *
 * So the clip is turned inside out. The band is an ordinary view moved with a
 * transform, and above it sits a static picture of the finished logo with the
 * shapes cut out of it. The band shows through the holes and nowhere else, and
 * because the cover repeats exactly what is already underneath it, it changes
 * nothing about the logo itself. Every frame of the highlight is pure
 * compositing.
 *
 * The cover shows the *finished* logo, so it may only appear once the artwork
 * is complete, and the band stays hidden until it has. Nothing is lost by
 * that: the band begins its first pass off to one corner and has not reached
 * any artwork yet by the time the cover is in place.
 *
 * For the same reason the cover is painted for one appearance: it has to
 * repeat the background it sits on, glow included.
 */
export function GlassHighlight({
  layout,
  clock,
  beam,
  appearance,
}: {
  layout: LogoLayout;
  clock: SharedValue<number>;
  /** Phase, from 0 to 1, of the looping highlight. */
  beam: SharedValue<number>;
  appearance: SplashAppearance;
}) {
  const isDark = appearance === "dark";
  const placement = layout.place([0, 0, VIEW_BOX.width, VIEW_BOX.height]);
  const { unit } = layout;
  const travel = GLASS.distance * unit;

  const reflectStyle = useAnimatedStyle(() => {
    const time = clock.get();
    const progress = trackProgress(time, REFLECT_TRACK);
    return {
      // Like the source's unfilled animation: hidden outside its pass.
      opacity: progress > 0 && progress < 1 && time >= COVER_OPAQUE_AT ? 1 : 0,
      transform: [{ translateX: travel * progress }],
    };
  });

  const beamStyle = useAnimatedStyle(() => {
    const sweep = beamSweep(beam.get(), SWEEP_FRACTION);
    return {
      opacity: sweep < 0 ? 0 : 1,
      transform: [{ translateX: sweep < 0 ? 0 : travel * sweep }],
    };
  });

  const coverStyle = useAnimatedStyle(() => {
    const linear = (clock.get() - COVER_FADE_START) / GLASS_COVER_FADE_MS;
    return { opacity: linear <= 0 ? 0 : linear >= 1 ? 1 : linear };
  });

  const bandFrame = {
    position: "absolute",
    left: GLASS.band[0] * unit,
    top: GLASS.band[1] * unit,
    width: GLASS.band[2] * unit,
    height: GLASS.band[3] * unit,
  } as const;

  return (
    <View style={[placement.frame, { overflow: "hidden" }]}>
      {/* The source rotates the band's coordinate system about the centre. */}
      <View
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: VIEW_BOX.width * unit,
          height: VIEW_BOX.height * unit,
          transformOrigin: [GLASS.pivot[0] * unit, GLASS.pivot[1] * unit, 0],
          transform: [{ rotate: `${GLASS.rotation}deg` }],
        }}
      >
        <Animated.View style={[bandFrame, reflectStyle]}>
          <Band />
        </Animated.View>
        <Animated.View style={[bandFrame, beamStyle]}>
          <Band />
        </Animated.View>
      </View>

      <Animated.View
        style={[
          { position: "absolute", left: 0, top: 0 },
          { width: placement.frame.width, height: placement.frame.height },
          coverStyle,
        ]}
      >
        <LayerSvg placement={placement}>
          <Defs>
            <GradientDefs gradients={FINISHED_GRADIENTS} />
            <Mask
              height={VIEW_BOX.height + 2 * BLEED}
              id={COVER_MASK_ID}
              maskUnits="userSpaceOnUse"
              width={VIEW_BOX.width + 2 * BLEED}
              x={-BLEED}
              y={-BLEED}
            >
              <Rect
                fill="#fff"
                height={VIEW_BOX.height + 2 * BLEED}
                width={VIEW_BOX.width + 2 * BLEED}
                x={-BLEED}
                y={-BLEED}
              />
              {GLASS.silhouettes.map((silhouette, index) => (
                <Path key={index} d={silhouette} fill="#000" />
              ))}
            </Mask>
          </Defs>
          <G mask={`url(#${COVER_MASK_ID})`}>
            <Rect
              fill={isDark ? DARK_BACKGROUND : LIGHT_BACKGROUND}
              height={VIEW_BOX.height + 2 * BLEED}
              width={VIEW_BOX.width + 2 * BLEED}
              x={-BLEED}
              y={-BLEED}
            />
            {isDark ? (
              <Rect
                fill={`url(#${AFDA_LOGO.halo.gradient.id})`}
                height={VIEW_BOX.height}
                width={VIEW_BOX.width}
              />
            ) : null}
            <Paints paints={FINISHED_PAINTS} />
          </G>
        </LayerSvg>
      </Animated.View>
    </View>
  );
}
