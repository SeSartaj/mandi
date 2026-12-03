import Animated, {
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
} from "react-native-reanimated";
import { Defs, G, Mask, Rect } from "react-native-svg";

import { AFDA_LOGO } from "../../lib/afda-logo.generated";
import { type LogoLayout, toLayerPoint } from "../../lib/layout";
import { trackProgress } from "../../lib/timeline";
import type { Gem } from "../../types";
import { GradientDefs, LayerSvg, Paints } from "./svg-primitives";

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedG = Animated.createAnimatedComponent(G);

const FORM_FROM_SCALE = AFDA_LOGO.gemForm.fromScale;
const FORM_DISTANCE = AFDA_LOGO.gemForm.fromTranslateY;

/**
 * The ruby or amber letterform.
 *
 * Three things overlap here, exactly as in the source: the whole shape settles
 * into place (a view transform), a soft-edged mask wipes it in from the top,
 * and its glass highlights fade up once the body is mostly there.
 */
export function GemLayer({
  gem,
  layout,
  clock,
}: {
  gem: Gem;
  layout: LogoLayout;
  clock: SharedValue<number>;
}) {
  const placement = layout.place(gem.art.box);
  const [originX, originY] = toLayerPoint(layout, placement, gem.origin);
  const [boxX, boxY, boxWidth, boxHeight] = gem.art.box;

  // Plain locals, so the worklets below capture numbers and tracks only.
  const formTrack = gem.form;
  const wipeTrack = gem.wipe.track;
  const glassTrack = gem.glass.fade;
  const [wipeX, wipeY, wipeWidth, wipeHeight] = gem.wipe.rect;
  const wipeDistance = gem.wipe.distance;
  const formDistance = FORM_DISTANCE * layout.unit;

  const formStyle = useAnimatedStyle(() => {
    const progress = trackProgress(clock.get(), formTrack);
    return {
      opacity: progress,
      transform: [
        { translateY: formDistance * (1 - progress) },
        { scale: FORM_FROM_SCALE + (1 - FORM_FROM_SCALE) * progress },
      ],
    };
  });

  const wipeProps = useAnimatedProps(() => ({
    y: wipeY + wipeDistance * (1 - trackProgress(clock.get(), wipeTrack)),
  }));

  const glassProps = useAnimatedProps(() => ({
    opacity: trackProgress(clock.get(), glassTrack),
  }));

  return (
    <Animated.View
      style={[
        placement.frame,
        { transformOrigin: [originX, originY, 0] },
        formStyle,
      ]}
    >
      <LayerSvg placement={placement}>
        <Defs>
          <GradientDefs gradients={[...gem.art.gradients, gem.wipe.gradient]} />
          <Mask
            height={boxHeight}
            id={gem.wipe.maskId}
            maskUnits="userSpaceOnUse"
            width={boxWidth}
            x={boxX}
            y={boxY}
          >
            <AnimatedRect
              animatedProps={wipeProps}
              fill={`url(#${gem.wipe.gradient.id})`}
              height={wipeHeight}
              width={wipeWidth}
              x={wipeX}
            />
          </Mask>
        </Defs>
        <G mask={`url(#${gem.wipe.maskId})`}>
          <Paints paints={gem.art.paints} />
          <AnimatedG animatedProps={glassProps}>
            <Paints paints={gem.glass.paints} />
          </AnimatedG>
        </G>
      </LayerSvg>
    </Animated.View>
  );
}
