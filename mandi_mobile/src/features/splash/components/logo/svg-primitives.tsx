import type { PropsWithChildren } from "react";
import Animated, {
  type SharedValue,
  useAnimatedProps,
} from "react-native-reanimated";
import Svg, {
  LinearGradient,
  Mask,
  Path,
  RadialGradient,
  Stop,
} from "react-native-svg";

import type { LayerPlacement } from "../../lib/layout";
import { trackProgress } from "../../lib/timeline";
import type {
  Box,
  GradientDef,
  PaintOp,
  RevealStroke,
  StrokeReveal,
  Track,
} from "../../types";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * Extra dash length, in user units, so that a rounding difference between our
 * path measurement and the platform's can never leave the far end of a mask
 * stroke unrevealed.
 */
const DASH_CUSHION = 0.5;

/** An `<Svg>` that fills the frame of the layer it is placed in. */
export function LayerSvg({
  placement,
  children,
}: PropsWithChildren<{ placement: LayerPlacement }>) {
  return (
    <Svg
      height={placement.frame.height}
      viewBox={placement.viewBox}
      width={placement.frame.width}
    >
      {children}
    </Svg>
  );
}

export function GradientDefs({
  gradients,
}: {
  gradients: readonly GradientDef[];
}) {
  return gradients.map((gradient) => {
    const units = gradient.userSpace ? "userSpaceOnUse" : "objectBoundingBox";
    const stops = gradient.stops.map((stop) => (
      <Stop
        key={stop.offset}
        offset={stop.offset}
        stopColor={stop.color}
        stopOpacity={stop.opacity}
      />
    ));

    return gradient.kind === "linear" ? (
      <LinearGradient
        key={gradient.id}
        gradientUnits={units}
        id={gradient.id}
        x1={gradient.x1}
        x2={gradient.x2}
        y1={gradient.y1}
        y2={gradient.y2}
      >
        {stops}
      </LinearGradient>
    ) : (
      <RadialGradient
        key={gradient.id}
        cx={gradient.cx}
        cy={gradient.cy}
        gradientUnits={units}
        id={gradient.id}
        r={gradient.r}
      >
        {stops}
      </RadialGradient>
    );
  });
}

/** Draws paint operations in source order. */
export function Paints({ paints }: { paints: readonly PaintOp[] }) {
  return paints.map((paint, index) => (
    <Path
      // The list is static artwork, so position is a stable identity.
      key={index}
      d={paint.d}
      fill={paint.fill ?? "none"}
      fillOpacity={paint.fillOpacity}
      stroke={paint.stroke}
      strokeLinejoin={paint.roundJoin ? "round" : undefined}
      strokeOpacity={paint.strokeOpacity}
      strokeWidth={paint.strokeWidth}
      transform={
        paint.offset
          ? `translate(${paint.offset[0]} ${paint.offset[1]})`
          : undefined
      }
    />
  ));
}

function RevealStrokePath({
  stroke,
  track,
  clock,
}: {
  stroke: RevealStroke;
  track: Track;
  clock: SharedValue<number>;
}) {
  const dash = stroke.length + DASH_CUSHION;

  // `pathLength="1"` is not available here, so the dash is expressed in real
  // length: offset by the whole stroke it shows nothing, at zero all of it.
  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: dash * (1 - trackProgress(clock.get(), track)),
  }));

  return (
    <AnimatedPath
      animatedProps={animatedProps}
      d={stroke.d}
      fill="none"
      stroke="#fff"
      strokeDasharray={[dash, dash]}
      strokeWidth={stroke.width}
    />
  );
}

/**
 * A luminance mask made of strokes that are drawn on over time, revealing
 * whatever references it along the path of the stroke.
 */
export function StrokeRevealMask({
  reveal,
  bounds,
  clock,
}: {
  reveal: StrokeReveal;
  /** Region the mask has to cover: the box of the artwork it reveals. */
  bounds: Box;
  clock: SharedValue<number>;
}) {
  return (
    <Mask
      height={bounds[3]}
      id={reveal.maskId}
      maskUnits="userSpaceOnUse"
      width={bounds[2]}
      x={bounds[0]}
      y={bounds[1]}
    >
      {reveal.strokes.map((stroke) => (
        <RevealStrokePath
          key={stroke.d}
          clock={clock}
          stroke={stroke}
          track={reveal.track}
        />
      ))}
    </Mask>
  );
}
