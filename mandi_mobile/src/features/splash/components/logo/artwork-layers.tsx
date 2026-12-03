import Animated, {
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";
import { Defs, G, Rect } from "react-native-svg";

import { AFDA_LOGO } from "../../lib/afda-logo.generated";
import type { LogoLayout } from "../../lib/layout";
import { progressAt, trackProgress } from "../../lib/timeline";
import type { Artwork, FadedArtwork, RevealedArtwork } from "../../types";
import {
  GradientDefs,
  LayerSvg,
  Paints,
  StrokeRevealMask,
} from "./svg-primitives";

/*
 * Worklets copy whatever they close over to the UI thread. The values below
 * are lifted out of `AFDA_LOGO` up front so that no worklet ever captures the
 * artwork itself, which is a quarter of a megabyte of path data.
 */
const { viewBox: VIEW_BOX, halo: HALO, lettering: LETTERING } = AFDA_LOGO;
const HALO_FADE = HALO.fade;
const RISE_DURATION = LETTERING.duration;
const RISE_CURVE = LETTERING.curve;
const RISE_DISTANCE = LETTERING.fromTranslateY;

interface LayerProps {
  layout: LogoLayout;
  clock: SharedValue<number>;
}

/**
 * The soft glow behind the logo; the first thing to appear.
 *
 * It is a lighter patch drawn for the dark background and would read as a
 * smudge on a light one, so its strength follows how dark the splash is.
 */
export function HaloLayer({
  layout,
  clock,
  darkness,
}: LayerProps & { darkness: SharedValue<number> }) {
  const placement = layout.place([0, 0, VIEW_BOX.width, VIEW_BOX.height]);

  const style = useAnimatedStyle(() => ({
    opacity: trackProgress(clock.get(), HALO_FADE) * darkness.get(),
  }));

  return (
    <Animated.View style={[placement.frame, style]}>
      <LayerSvg placement={placement}>
        <Defs>
          <GradientDefs gradients={[HALO.gradient]} />
        </Defs>
        <Rect
          fill={`url(#${HALO.gradient.id})`}
          height={VIEW_BOX.height}
          width={VIEW_BOX.width}
        />
      </LayerSvg>
    </Animated.View>
  );
}

/** Artwork that simply fades in. */
export function FadedLayer({
  layer,
  layout,
  clock,
}: LayerProps & { layer: FadedArtwork }) {
  const placement = layout.place(layer.art.box);
  const { fade } = layer;

  const style = useAnimatedStyle(() => ({
    opacity: trackProgress(clock.get(), fade),
  }));

  return (
    <Animated.View style={[placement.frame, style]}>
      <LayerSvg placement={placement}>
        <Defs>
          <GradientDefs gradients={layer.art.gradients} />
        </Defs>
        <Paints paints={layer.art.paints} />
      </LayerSvg>
    </Animated.View>
  );
}

/**
 * Artwork that is written on: a mask stroke is drawn along it while, for the
 * text, the group fades in.
 *
 * Only the mask changes from frame to frame, so the layer is cropped to its
 * artwork to keep each repaint small.
 */
export function RevealedLayer({
  layer,
  layout,
  clock,
}: LayerProps & { layer: RevealedArtwork }) {
  const placement = layout.place(layer.art.box);
  const { fade } = layer;

  const style = useAnimatedStyle(() => ({
    opacity: fade ? trackProgress(clock.get(), fade) : 1,
  }));

  return (
    <Animated.View style={[placement.frame, style]}>
      <LayerSvg placement={placement}>
        <Defs>
          <GradientDefs gradients={layer.art.gradients} />
          <StrokeRevealMask
            bounds={layer.art.box}
            clock={clock}
            reveal={layer.reveal}
          />
        </Defs>
        <G mask={`url(#${layer.reveal.maskId})`}>
          <Paints paints={layer.art.paints} />
        </G>
      </LayerSvg>
    </Animated.View>
  );
}

function Letter({
  art,
  delay,
  layout,
  clock,
}: LayerProps & { art: Artwork; delay: number }) {
  const placement = layout.place(art.box);
  const distance = RISE_DISTANCE * layout.unit;

  const style = useAnimatedStyle(() => {
    const progress = progressAt(clock.get(), delay, RISE_DURATION, RISE_CURVE);
    return {
      opacity: progress,
      transform: [{ translateY: distance * (1 - progress) }],
    };
  });

  return (
    <Animated.View style={[placement.frame, style]}>
      <LayerSvg placement={placement}>
        <Defs>
          <GradientDefs gradients={art.gradients} />
        </Defs>
        <Paints paints={art.paints} />
      </LayerSvg>
    </Animated.View>
  );
}

/** The four letters of "AFDA", rising in one after another. */
export function LetteringLayer({ layout, clock }: LayerProps) {
  return LETTERING.letters.map((letter) => (
    <Letter
      key={letter.delay}
      art={letter.art}
      clock={clock}
      delay={letter.delay}
      layout={layout}
    />
  ));
}
