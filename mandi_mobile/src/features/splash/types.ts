/**
 * Shapes of the data compiled from `assets/icons/afda-logo-animated.svg` by
 * `scripts/generate-splash-logo.mjs`, and of the splash lifecycle.
 *
 * All geometry is in the SVG's own user units; the layout helper converts it
 * to device pixels at render time.
 */

/** Control points of a CSS `cubic-bezier()` timing function. */
export type CubicBezier = readonly [
  x1: number,
  y1: number,
  x2: number,
  y2: number,
];

/** One CSS animation on the entrance timeline, in milliseconds. */
export interface Track {
  readonly delay: number;
  readonly duration: number;
  /** `null` is the `linear` timing function. */
  readonly curve: CubicBezier | null;
}

export type Box = readonly [x: number, y: number, width: number, height: number];
export type Point = readonly [x: number, y: number];

export interface GradientStop {
  readonly offset: number;
  readonly color: string;
  readonly opacity?: number;
}

interface GradientBase {
  readonly id: string;
  /** `true` for `gradientUnits="userSpaceOnUse"`. */
  readonly userSpace: boolean;
  readonly stops: readonly GradientStop[];
}

export interface LinearGradientDef extends GradientBase {
  readonly kind: "linear";
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface RadialGradientDef extends GradientBase {
  readonly kind: "radial";
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
}

export type GradientDef = LinearGradientDef | RadialGradientDef;

/** One `<path>` or `<use>` of the source, with its presentation resolved. */
export interface PaintOp {
  readonly d: string;
  readonly fill?: string;
  readonly fillOpacity?: number;
  readonly stroke?: string;
  readonly strokeOpacity?: number;
  readonly strokeWidth?: number;
  readonly roundJoin?: boolean;
  /** `transform="translate(x y)"` of the source element. */
  readonly offset?: Point;
}

/** A group of paint operations and the box that contains all of them. */
export interface Artwork {
  readonly box: Box;
  readonly gradients: readonly GradientDef[];
  readonly paints: readonly PaintOp[];
}

/** A mask stroke that is drawn on (`stroke-dashoffset`) to reveal artwork. */
export interface RevealStroke {
  readonly d: string;
  readonly width: number;
  /** Total length, standing in for the source's `pathLength="1"`. */
  readonly length: number;
}

export interface StrokeReveal {
  readonly maskId: string;
  readonly track: Track;
  readonly strokes: readonly RevealStroke[];
}

/** Artwork revealed by drawing a mask stroke over it. */
export interface RevealedArtwork {
  readonly art: Artwork;
  readonly reveal: StrokeReveal;
  /** Opacity fade of the whole group; absent when the reveal is the only motion. */
  readonly fade?: Track;
}

export interface FadedArtwork {
  readonly art: Artwork;
  readonly fade: Track;
}

export interface WheatLeaf {
  readonly d: string;
  readonly box: Box;
  readonly delay: number;
  /** `transform-origin` the leaf scales about. */
  readonly origin: Point;
}

export interface WheatSide {
  readonly stem: { readonly d: string; readonly length: number; readonly box: Box };
  readonly fill: string;
  readonly gradient: GradientDef;
  readonly leaves: readonly WheatLeaf[];
}

/** The ruby and amber letterforms, wiped in from the top behind a soft edge. */
export interface Gem {
  readonly art: Artwork;
  readonly glass: { readonly paints: readonly PaintOp[]; readonly fade: Track };
  readonly origin: Point;
  readonly form: Track;
  readonly wipe: {
    readonly maskId: string;
    readonly track: Track;
    readonly rect: Box;
    /** Vertical travel of the mask rectangle; negative starts above. */
    readonly distance: number;
    readonly gradient: GradientDef;
  };
}

export interface LogoData {
  readonly viewBox: { readonly width: number; readonly height: number };
  readonly background: string;
  /** End of the last non-looping track: the entrance is over at this time. */
  readonly entranceDuration: number;
  /**
   * Time at which every piece of artwork has reached its final state. What
   * remains of the entrance after this only plays over the finished logo.
   */
  readonly artworkCompleteAt: number;
  /** The source's `prefers-reduced-motion` replacement for the entrance. */
  readonly reducedMotionFade: Track;
  readonly halo: { readonly gradient: GradientDef; readonly fade: Track };
  readonly settle: {
    readonly track: Track;
    readonly fromScale: number;
    readonly origin: Point;
  };
  readonly ribbon: RevealedArtwork;
  readonly wheat: {
    readonly sides: readonly WheatSide[];
    readonly stem: {
      readonly color: string;
      readonly width: number;
      readonly opacity: number;
      /** Share of the fade track spent at full opacity before fading out. */
      readonly holdFraction: number;
      readonly draw: Track;
      readonly fade: Track;
    };
    readonly leaf: {
      readonly duration: number;
      readonly curve: CubicBezier | null;
      readonly fromScale: number;
    };
    readonly whole: FadedArtwork;
    readonly glass: FadedArtwork;
  };
  readonly gems: readonly Gem[];
  readonly gemForm: { readonly fromScale: number; readonly fromTranslateY: number };
  readonly texts: readonly RevealedArtwork[];
  readonly lettering: {
    readonly duration: number;
    readonly curve: CubicBezier | null;
    readonly fromTranslateY: number;
    readonly letters: readonly { readonly art: Artwork; readonly delay: number }[];
  };
  readonly ribbonText: RevealedArtwork;
  readonly glass: {
    /** Shapes the moving highlight is clipped to. */
    readonly silhouettes: readonly string[];
    readonly shine: GradientDef;
    /** The highlight band, in the rotated frame. */
    readonly band: Box;
    readonly rotation: number;
    readonly pivot: Point;
    /** Travel of the band along the rotated x axis. */
    readonly distance: number;
    /** Travel after which the leading edge of the band first reaches artwork. */
    readonly contactDistance: number;
    /** The single pass that closes the entrance. */
    readonly reflect: Track;
    /** The infinite loop that follows it. */
    readonly beam: { readonly track: Track; readonly sweepFraction: number };
  };
}

/** The two looks of the splash; it follows the app's resolved theme mode. */
export type SplashAppearance = "light" | "dark";

/**
 * - `preparing`: mounted behind the native splash, waiting for its first frame.
 * - `entering`: native splash hidden, entrance animation running.
 * - `holding`: entrance finished, app not ready; only the highlight loops.
 * - `exiting`: dissolving into the app.
 * - `hidden`: unmounted for the rest of the session.
 */
export type SplashPhase =
  | "preparing"
  | "entering"
  | "holding"
  | "exiting"
  | "hidden";

export interface SplashState {
  readonly phase: SplashPhase;
  /**
   * The splash may leave: the first usable screen is rendered underneath it,
   * or the startup watchdog stopped waiting for that.
   */
  readonly released: boolean;
}

export type SplashEvent =
  | { readonly type: "OVERLAY_READY" }
  | { readonly type: "ENTRANCE_FINISHED" }
  | { readonly type: "APP_READY" }
  | { readonly type: "WATCHDOG_EXPIRED" }
  | { readonly type: "EXIT_FINISHED" };
