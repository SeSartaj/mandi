/**
 * Checks for the pure parts of the animated splash screen: the data compiled
 * from the SVG, the timing maths that replays its keyframes, the pixel layout
 * of its layers and the state machine that decides when it leaves.
 *
 * Like the other verify scripts this uses `node:test` with the TypeScript
 * loader in `scripts/ts-loader.mjs`. Run it with `npm run verify:splash`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  GLASS_COVER_FADE_MS,
  LIGHT_BACKGROUND,
} from "../src/features/splash/constants.ts";
import { AFDA_LOGO } from "../src/features/splash/lib/afda-logo.generated.ts";
import { createLogoLayout, toLayerPoint } from "../src/features/splash/lib/layout.ts";
import {
  INITIAL_SPLASH_STATE,
  splashReducer,
} from "../src/features/splash/lib/splash-phase.ts";
import {
  beamSweep,
  cubicBezier,
  progressAt,
  stemOpacity,
  trackProgress,
} from "../src/features/splash/lib/timeline.ts";
import {
  compileLogoModule,
  SOURCE_URL,
  TARGET_URL,
} from "./generate-splash-logo.mjs";

const projectFile = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

const isTrack = (value) =>
  typeof value === "object" &&
  value !== null &&
  typeof value.delay === "number" &&
  typeof value.duration === "number" &&
  "curve" in value;

/** Every track in the compiled logo, with the path that leads to it. */
function collectTracks(value, path = "logo", found = []) {
  if (typeof value !== "object" || value === null) return found;
  if (isTrack(value)) {
    found.push({ path, track: value });
    return found;
  }
  for (const [key, child] of Object.entries(value)) {
    collectTracks(child, `${path}.${key}`, found);
  }
  return found;
}

/* ----------------------------- compiled artwork --------------------------- */

test("the generated module matches the SVG", () => {
  const expected = compileLogoModule(readFileSync(SOURCE_URL, "utf8"));
  const actual = readFileSync(TARGET_URL, "utf8").replace(/\r\n?/g, "\n");
  assert.equal(
    actual,
    expected,
    "afda-logo.generated.ts is stale; run `npm run generate:splash`",
  );
});

test("the native splash matches the animated splash's opening frame", () => {
  const { plugins, userInterfaceStyle } = JSON.parse(projectFile("app.json")).expo;
  const [, options] = plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen",
  );

  // The animation opens on its bare background, so in each appearance the
  // native splash has to be that same color, with no image to pop away.
  assert.equal(
    options.backgroundColor.toLowerCase(),
    LIGHT_BACKGROUND.toLowerCase(),
  );
  assert.equal(
    options.dark.backgroundColor.toLowerCase(),
    AFDA_LOGO.background.toLowerCase(),
  );
  assert.equal(options.image, undefined);
  assert.equal(options.dark.image, undefined);
  // Without this the native splash would never use its dark variant.
  assert.equal(userInterfaceStyle, "automatic");
});

test("every piece of the logo was compiled", () => {
  assert.equal(AFDA_LOGO.wheat.sides.length, 2);
  for (const side of AFDA_LOGO.wheat.sides) {
    assert.ok(side.leaves.length > 50, "a wheat ear lost its grains");
    assert.ok(side.stem.length > 0);
  }
  assert.equal(AFDA_LOGO.gems.length, 2);
  assert.equal(AFDA_LOGO.texts.length, 3);
  assert.equal(AFDA_LOGO.lettering.letters.length, 4);
  assert.equal(AFDA_LOGO.glass.silhouettes.length, 10);

  for (const layer of [AFDA_LOGO.ribbon, AFDA_LOGO.ribbonText, ...AFDA_LOGO.texts]) {
    for (const stroke of layer.reveal.strokes) {
      assert.ok(stroke.length > 0 && stroke.width > 0);
    }
  }
});

test("the entrance ends with its last one-shot animation", () => {
  const tracks = collectTracks(AFDA_LOGO).filter(
    ({ path }) => !path.includes("glass.beam") && !path.includes("reducedMotion"),
  );
  assert.ok(tracks.length > 15, "expected the timeline to be populated");

  let latest = 0;
  for (const { path, track } of tracks) {
    const end = track.delay + track.duration;
    assert.ok(
      end <= AFDA_LOGO.entranceDuration,
      `${path} ends at ${end} ms, after the entrance`,
    );
    latest = Math.max(latest, end);
  }
  for (const side of AFDA_LOGO.wheat.sides) {
    for (const leaf of side.leaves) {
      latest = Math.max(latest, leaf.delay + AFDA_LOGO.wheat.leaf.duration);
    }
  }
  assert.equal(latest, AFDA_LOGO.entranceDuration);

  // The loop only begins once the entrance is over.
  assert.ok(AFDA_LOGO.glass.beam.track.delay >= AFDA_LOGO.entranceDuration);
});

test("the highlight is clipped before it can reach the artwork", () => {
  const { reflect, distance, contactDistance, beam } = AFDA_LOGO.glass;
  const coverOpaqueAt = AFDA_LOGO.artworkCompleteAt + GLASS_COVER_FADE_MS;

  // The layer that clips the highlight shows the finished logo, so it cannot
  // appear before the artwork is complete...
  assert.ok(AFDA_LOGO.artworkCompleteAt <= AFDA_LOGO.entranceDuration);
  // ...and it must be fully in place while the band is still crossing empty
  // background, or the first pass would start late or unclipped.
  const travelled = distance * trackProgress(coverOpaqueAt, reflect);
  assert.ok(
    travelled < contactDistance,
    `the band is ${travelled.toFixed(1)} units in when the cover lands, but meets artwork at ${contactDistance.toFixed(1)}`,
  );
  assert.ok(coverOpaqueAt <= beam.track.delay);
});

test("every artwork box contains the pieces placed inside it", () => {
  const { width, height } = AFDA_LOGO.viewBox;
  const boxes = [
    AFDA_LOGO.ribbon.art.box,
    AFDA_LOGO.wheat.whole.art.box,
    AFDA_LOGO.wheat.glass.art.box,
    ...AFDA_LOGO.gems.map((gem) => gem.art.box),
    ...AFDA_LOGO.texts.map((text) => text.art.box),
    ...AFDA_LOGO.lettering.letters.map((letter) => letter.art.box),
    AFDA_LOGO.ribbonText.art.box,
    ...AFDA_LOGO.wheat.sides.flatMap((side) => [
      side.stem.box,
      ...side.leaves.map((leaf) => leaf.box),
    ]),
  ];
  for (const [x, y, w, h] of boxes) {
    assert.ok(w > 0 && h > 0);
    assert.ok(x >= 0 && y >= 0 && x + w <= width && y + h <= height);
  }
});

/* --------------------------------- timing -------------------------------- */

/** Slow but obviously correct reference: bisect x(t), then read y(t). */
function referenceBezier(progress, [x1, y1, x2, y2]) {
  const at = (t, a, b) =>
    3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2;
    if (at(middle, x1, x2) < progress) low = middle;
    else high = middle;
  }
  return at((low + high) / 2, y1, y2);
}

const usedCurves = [
  ...new Map(
    collectTracks(AFDA_LOGO)
      .map(({ track }) => track.curve)
      .concat([AFDA_LOGO.wheat.leaf.curve, AFDA_LOGO.lettering.curve])
      .filter(Boolean)
      .map((curve) => [curve.join(), curve]),
  ).values(),
];

test("evaluates the SVG's timing curves exactly", () => {
  assert.ok(usedCurves.length >= 2);
  const curves = [...usedCurves, [0.25, 0.1, 0.25, 1], [0.42, 0, 1, 1], [0, 0, 1, 1]];

  for (const curve of curves) {
    assert.equal(cubicBezier(0, curve), 0);
    assert.equal(cubicBezier(1, curve), 1);
    assert.equal(cubicBezier(-0.5, curve), 0);
    assert.equal(cubicBezier(1.5, curve), 1);

    let previous = 0;
    for (let step = 1; step < 1000; step += 1) {
      const progress = step / 1000;
      const value = cubicBezier(progress, curve);
      assert.ok(
        Math.abs(value - referenceBezier(progress, curve)) < 1e-4,
        `cubic-bezier(${curve}) is off at ${progress}`,
      );
      assert.ok(value >= previous - 1e-6, `cubic-bezier(${curve}) went backwards`);
      previous = value;
    }
  }

  // A symmetric ease-in-out passes through its own midpoint.
  assert.ok(Math.abs(cubicBezier(0.5, [0.65, 0, 0.35, 1]) - 0.5) < 1e-6);
});

test("holds both ends of a track, like fill-mode both", () => {
  const track = { delay: 100, duration: 200, curve: null };
  assert.equal(trackProgress(0, track), 0);
  assert.equal(trackProgress(100, track), 0);
  assert.equal(trackProgress(200, track), 0.5);
  assert.equal(trackProgress(300, track), 1);
  assert.equal(trackProgress(9000, track), 1);
  assert.equal(progressAt(200, 100, 200, null), 0.5);
});

test("fades a stem only over the tail of its track", () => {
  const { fade, holdFraction, opacity } = AFDA_LOGO.wheat.stem;
  const at = (fraction) =>
    stemOpacity(fade.delay + fade.duration * fraction, fade, holdFraction, opacity);

  assert.equal(stemOpacity(0, fade, holdFraction, opacity), 0);
  assert.equal(at(0.01), opacity);
  assert.equal(at(holdFraction), opacity);
  assert.ok(Math.abs(at((1 + holdFraction) / 2) - opacity / 2) < 1e-9);
  assert.equal(at(1), 0);
  assert.equal(at(2), 0);
});

test("sweeps the highlight for part of each cycle and rests for the rest", () => {
  const { sweepFraction } = AFDA_LOGO.glass.beam;
  assert.ok(sweepFraction > 0 && sweepFraction < 1);

  assert.equal(beamSweep(0, sweepFraction), -1);
  assert.ok(Math.abs(beamSweep(sweepFraction / 2, sweepFraction) - 0.5) < 1e-9);
  assert.equal(beamSweep(sweepFraction, sweepFraction), -1);
  assert.equal(beamSweep(0.99, sweepFraction), -1);
});

/* --------------------------------- layout -------------------------------- */

test("places every layer on whole device pixels at one shared scale", () => {
  for (const [targetWidth, pixelRatio] of [
    [244.8, 2],
    [265.2, 3],
    [280.5, 2.625],
    [340, 1],
    [291.72, 3.5],
  ]) {
    const layout = createLogoLayout(targetWidth, pixelRatio, AFDA_LOGO.viewBox);
    const pixelsPerUnit = layout.unit * pixelRatio;
    const whole = (value) => Math.abs(value - Math.round(value)) < 1e-6;

    assert.ok(whole(layout.width * pixelRatio));
    assert.ok(Math.abs(layout.width - targetWidth) <= 1 / pixelRatio);

    for (const box of [
      [0, 0, AFDA_LOGO.viewBox.width, AFDA_LOGO.viewBox.height],
      AFDA_LOGO.gems[0].art.box,
      AFDA_LOGO.texts[0].art.box,
      AFDA_LOGO.wheat.sides[0].leaves[7].box,
    ]) {
      const { frame, viewBox } = layout.place(box);
      const [x, y, width, height] = viewBox.split(" ").map(Number);

      for (const edge of [frame.left, frame.top, frame.width, frame.height]) {
        assert.ok(whole(edge * pixelRatio), `${edge} dp is off the pixel grid`);
      }
      // The frame only ever grows, so no artwork is cut off...
      assert.ok(x <= box[0] + 1e-6 && y <= box[1] + 1e-6);
      assert.ok(x + width >= box[0] + box[2] - 1e-6);
      assert.ok(y + height >= box[1] + box[3] - 1e-6);
      // ...and it maps onto its viewBox at exactly the shared scale.
      assert.ok(Math.abs((frame.width * pixelRatio) / width - pixelsPerUnit) < 1e-6);
      assert.ok(Math.abs((frame.height * pixelRatio) / height - pixelsPerUnit) < 1e-6);
      assert.ok(Math.abs(frame.left / layout.unit - x) < 1e-6);
    }
  }
});

test("converts artwork points into layer coordinates", () => {
  const layout = createLogoLayout(300, 2, AFDA_LOGO.viewBox);
  const gem = AFDA_LOGO.gems[0];
  const placement = layout.place(gem.art.box);
  const [x, y] = toLayerPoint(layout, placement, gem.origin);

  assert.ok(Math.abs(x + placement.frame.left - gem.origin[0] * layout.unit) < 1e-9);
  assert.ok(Math.abs(y + placement.frame.top - gem.origin[1] * layout.unit) < 1e-9);
  assert.ok(x > 0 && x < placement.frame.width);
});

/* ------------------------------- lifecycle ------------------------------- */

const run = (...types) =>
  types.reduce((state, type) => splashReducer(state, { type }), INITIAL_SPLASH_STATE);

test("starts behind the native splash", () => {
  assert.deepEqual(INITIAL_SPLASH_STATE, { phase: "preparing", released: false });
});

test("waits for the entrance when the app is ready first", () => {
  const entering = run("OVERLAY_READY", "APP_READY");
  // The animation is never cut short by a fast startup.
  assert.deepEqual(entering, { phase: "entering", released: true });
  assert.equal(splashReducer(entering, { type: "ENTRANCE_FINISHED" }).phase, "exiting");
});

test("holds the finished logo when the entrance is done first", () => {
  const holding = run("OVERLAY_READY", "ENTRANCE_FINISHED");
  assert.deepEqual(holding, { phase: "holding", released: false });
  assert.equal(splashReducer(holding, { type: "APP_READY" }).phase, "exiting");
});

test("remembers an app that was ready before the overlay had a frame", () => {
  assert.equal(run("APP_READY").phase, "preparing");
  assert.equal(run("APP_READY", "OVERLAY_READY").phase, "entering");
  assert.equal(
    run("APP_READY", "OVERLAY_READY", "ENTRANCE_FINISHED").phase,
    "exiting",
  );
});

test("never leaves without both conditions", () => {
  assert.equal(run("OVERLAY_READY").phase, "entering");
  assert.equal(run("OVERLAY_READY", "ENTRANCE_FINISHED").phase, "holding");
  // An exit cannot be finished before it started.
  assert.equal(run("OVERLAY_READY", "EXIT_FINISHED").phase, "entering");
  assert.equal(
    run("OVERLAY_READY", "ENTRANCE_FINISHED", "EXIT_FINISHED").phase,
    "holding",
  );
});

test("plays each stage once and stays hidden", () => {
  const hidden = run("OVERLAY_READY", "APP_READY", "ENTRANCE_FINISHED", "EXIT_FINISHED");
  assert.deepEqual(hidden, { phase: "hidden", released: true });

  // Nothing that arrives late can bring the splash back or replay it.
  for (const type of [
    "OVERLAY_READY",
    "ENTRANCE_FINISHED",
    "APP_READY",
    "WATCHDOG_EXPIRED",
    "EXIT_FINISHED",
  ]) {
    assert.equal(splashReducer(hidden, { type }), hidden);
  }

  const exiting = run("OVERLAY_READY", "APP_READY", "ENTRANCE_FINISHED");
  assert.equal(splashReducer(exiting, { type: "ENTRANCE_FINISHED" }), exiting);
  assert.equal(splashReducer(exiting, { type: "APP_READY" }), exiting);
});

test("the watchdog releases a stuck startup without skipping the entrance", () => {
  assert.equal(
    run("OVERLAY_READY", "ENTRANCE_FINISHED", "WATCHDOG_EXPIRED").phase,
    "exiting",
  );
  assert.deepEqual(run("OVERLAY_READY", "WATCHDOG_EXPIRED"), {
    phase: "entering",
    released: true,
  });
  // With no overlay on screen there is nothing to dissolve from.
  assert.deepEqual(run("WATCHDOG_EXPIRED"), { phase: "hidden", released: true });
});
