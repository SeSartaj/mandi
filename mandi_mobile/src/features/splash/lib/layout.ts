import type { Box, Point } from "../types";

/**
 * The logo is drawn as a stack of separate views so that most of its motion is
 * plain compositing. For the pieces to line up exactly they all have to share
 * one scale *and* sit on whole device pixels: a layer that starts on a
 * fraction of a pixel is rounded by the layout engine and ends up a hair away
 * from its neighbours.
 *
 * This helper fixes the scale once, then expands every layer's box outwards to
 * the pixel grid and reports the matching `viewBox`.
 */

export interface LayerFrame {
  readonly position: "absolute";
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface LayerPlacement {
  readonly frame: LayerFrame;
  /** `viewBox` that maps the frame onto the artwork at the shared scale. */
  readonly viewBox: string;
}

export interface LogoLayout {
  readonly width: number;
  readonly height: number;
  /** Density-independent pixels per SVG user unit. */
  readonly unit: number;
  place(box: Box): LayerPlacement;
}

/** Absorbs floating point noise so an exact pixel is not rounded past. */
const EPSILON = 1e-6;

export function createLogoLayout(
  targetWidth: number,
  pixelRatio: number,
  viewBox: { readonly width: number; readonly height: number },
): LogoLayout {
  const widthInPixels = Math.max(1, Math.round(targetWidth * pixelRatio));
  const pixelsPerUnit = widthInPixels / viewBox.width;

  const place = (box: Box): LayerPlacement => {
    const left = Math.floor(box[0] * pixelsPerUnit + EPSILON);
    const top = Math.floor(box[1] * pixelsPerUnit + EPSILON);
    const right = Math.ceil((box[0] + box[2]) * pixelsPerUnit - EPSILON);
    const bottom = Math.ceil((box[1] + box[3]) * pixelsPerUnit - EPSILON);

    return {
      frame: {
        position: "absolute",
        left: left / pixelRatio,
        top: top / pixelRatio,
        width: (right - left) / pixelRatio,
        height: (bottom - top) / pixelRatio,
      },
      viewBox: [left, top, right - left, bottom - top]
        .map((pixels) => pixels / pixelsPerUnit)
        .join(" "),
    };
  };

  const bounds = place([0, 0, viewBox.width, viewBox.height]).frame;

  return {
    width: bounds.width,
    height: bounds.height,
    unit: pixelsPerUnit / pixelRatio,
    place,
  };
}

/** A point of the artwork in the coordinates of the layer that contains it. */
export function toLayerPoint(
  layout: LogoLayout,
  placement: LayerPlacement,
  point: Point,
): [x: number, y: number] {
  return [
    point[0] * layout.unit - placement.frame.left,
    point[1] * layout.unit - placement.frame.top,
  ];
}
