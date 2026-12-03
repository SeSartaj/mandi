import Animated, {
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
} from "react-native-reanimated";
import { Defs, Path } from "react-native-svg";

import { AFDA_LOGO } from "../../lib/afda-logo.generated";
import { type LogoLayout, toLayerPoint } from "../../lib/layout";
import { cubicBezier, stemOpacity, trackProgress } from "../../lib/timeline";
import type { WheatLeaf, WheatSide } from "../../types";
import { GradientDefs, LayerSvg } from "./svg-primitives";

const AnimatedPath = Animated.createAnimatedComponent(Path);

// Lifted out so worklets close over these few values, never the artwork.
const { stem: STEM, leaf: LEAF } = AFDA_LOGO.wheat;
const STEM_DRAW = STEM.draw;
const STEM_FADE = STEM.fade;
const STEM_HOLD = STEM.holdFraction;
const STEM_OPACITY = STEM.opacity;
const LEAF_DURATION = LEAF.duration;
const LEAF_CURVE = LEAF.curve;
const LEAF_FROM_SCALE = LEAF.fromScale;

/*
 * A leaf spends almost all of the entrance at one of these two ends. Returning
 * the same object lets Reanimated see that nothing changed and skip the
 * update, which matters with 130 leaves listening to one clock.
 */
const LEAF_HIDDEN = { opacity: 0, transform: [{ scale: LEAF_FROM_SCALE }] };
const LEAF_SHOWN = { opacity: 1, transform: [{ scale: 1 }] };

interface LayerProps {
  layout: LogoLayout;
  clock: SharedValue<number>;
}

/** The stalk, drawn from the base upwards and faded out once the ear is full. */
function Stem({ side, layout, clock }: LayerProps & { side: WheatSide }) {
  const placement = layout.place(side.stem.box);
  const { length } = side.stem;

  const style = useAnimatedStyle(() => ({
    opacity: stemOpacity(clock.get(), STEM_FADE, STEM_HOLD, STEM_OPACITY),
  }));

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: length * (1 - trackProgress(clock.get(), STEM_DRAW)),
  }));

  return (
    <Animated.View style={[placement.frame, style]}>
      <LayerSvg placement={placement}>
        <AnimatedPath
          animatedProps={animatedProps}
          d={side.stem.d}
          fill="none"
          stroke={STEM.color}
          strokeDasharray={[length, length]}
          strokeLinecap="round"
          strokeWidth={STEM.width}
        />
      </LayerSvg>
    </Animated.View>
  );
}

/**
 * One grain, popping open about the point where it meets the stalk.
 *
 * Each grain is its own small view so that its scale and opacity are pure
 * compositing: nothing is redrawn while the ear fills in.
 */
function Leaf({
  leaf,
  side,
  layout,
  clock,
}: LayerProps & { leaf: WheatLeaf; side: WheatSide }) {
  const placement = layout.place(leaf.box);
  const [originX, originY] = toLayerPoint(layout, placement, leaf.origin);
  const { delay } = leaf;

  const style = useAnimatedStyle(() => {
    const linear = (clock.get() - delay) / LEAF_DURATION;
    if (linear <= 0) return LEAF_HIDDEN;
    if (linear >= 1) return LEAF_SHOWN;

    const progress =
      LEAF_CURVE === null ? linear : cubicBezier(linear, LEAF_CURVE);
    return {
      opacity: progress,
      transform: [
        { scale: LEAF_FROM_SCALE + (1 - LEAF_FROM_SCALE) * progress },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        placement.frame,
        { transformOrigin: [originX, originY, 0] },
        style,
      ]}
    >
      <LayerSvg placement={placement}>
        <Defs>
          <GradientDefs gradients={[side.gradient]} />
        </Defs>
        <Path d={leaf.d} fill={side.fill} />
      </LayerSvg>
    </Animated.View>
  );
}

/** One ear of wheat: its stalk and the grains that open along it. */
export function WheatSideLayers({
  side,
  layout,
  clock,
}: LayerProps & { side: WheatSide }) {
  return (
    <>
      <Stem clock={clock} layout={layout} side={side} />
      {side.leaves.map((leaf, index) => (
        <Leaf
          // Static artwork: a grain's position in the list never changes.
          key={index}
          clock={clock}
          layout={layout}
          leaf={leaf}
          side={side}
        />
      ))}
    </>
  );
}
