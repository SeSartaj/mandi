/**
 * Compiles `assets/icons/afda-logo-animated.svg` into the typed data module
 * the animated splash screen renders from.
 *
 * The SVG animates itself with CSS keyframes, which `react-native-svg` does
 * not execute. Rather than redrawing the logo by hand, this script reads the
 * artwork, the per-element timings and the keyframe parameters straight out of
 * the file, so the SVG stays the single source of truth: change the SVG, run
 * `npm run generate:splash`, and the app follows.
 *
 * What the keyframes *do* is ported by hand in `src/features/splash`. This
 * script therefore refuses to run if a keyframe no longer has the shape that
 * port was written against, instead of silently producing a wrong animation.
 *
 * No dependencies: the file is machine-written and regular, so a small XML,
 * CSS and path reader is enough.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const SOURCE_URL = new URL(
  "../assets/icons/afda-logo-animated.svg",
  import.meta.url,
);
export const TARGET_URL = new URL(
  "../src/features/splash/lib/afda-logo.generated.ts",
  import.meta.url,
);

/** Room around artwork for antialiasing and half a hairline stroke. */
const ARTWORK_PADDING = 2;

const fail = (message) => {
  throw new Error(`[generate-splash-logo] ${message}`);
};

/* ---------------------------------- XML ---------------------------------- */

function parseXml(source) {
  const root = { tag: "#root", attrs: {}, children: [], parent: null };
  const stack = [root];
  const tagPattern =
    /<(\/)?([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/)?>/g;

  for (const [, closing, tag, rawAttrs, selfClosing] of source.matchAll(
    tagPattern,
  )) {
    if (closing) {
      stack.pop();
      continue;
    }
    const attrs = {};
    for (const [, name, value] of rawAttrs.matchAll(
      /([\w:.-]+)\s*=\s*"([^"]*)"/g,
    )) {
      attrs[name] = value;
    }
    const parent = stack.at(-1);
    const node = { tag, attrs, children: [], parent };
    parent.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function indexById(root) {
  const index = new Map();
  const visit = (node) => {
    if (node.attrs.id) index.set(node.attrs.id, node);
    node.children.forEach(visit);
  };
  visit(root);
  return index;
}

const hasClass = (node, name) =>
  (node.attrs.class ?? "").split(/\s+/).includes(name);

/** Reads `a:1;b:2` from an inline `style` attribute. */
function inlineStyle(node) {
  return parseDeclarations(node.attrs.style ?? "");
}

/* ---------------------------------- CSS ---------------------------------- */

/** Splits on a separator that is not inside parentheses. */
function splitTopLevel(value, separator) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

function parseDeclarations(body) {
  const declarations = new Map();
  for (const declaration of body.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon === -1) continue;
    declarations.set(
      declaration.slice(0, colon).trim(),
      declaration.slice(colon + 1).trim(),
    );
  }
  return declarations;
}

function parseRules(css) {
  const rules = new Map();
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const selector of selectors.split(",")) {
      const key = selector.trim();
      const merged = rules.get(key) ?? new Map();
      for (const [property, value] of parseDeclarations(body)) {
        merged.set(property, value);
      }
      rules.set(key, merged);
    }
  }
  return rules;
}

function parseStyles(css) {
  const nested = "((?:[^{}]*\\{[^{}]*\\})*)\\s*";
  const keyframes = new Map();
  const media = new Map();

  let rest = css.replace(
    new RegExp(`@keyframes\\s+([\\w-]+)\\s*\\{${nested}\\}`, "g"),
    (_, name, body) => {
      keyframes.set(name, body.trim());
      return "";
    },
  );
  rest = rest.replace(
    new RegExp(`@media\\s*([^{]+)\\{${nested}\\}`, "g"),
    (_, query, body) => {
      media.set(query.trim(), parseRules(body));
      return "";
    },
  );

  return { rules: parseRules(rest), keyframes, media };
}

const TIMING_KEYWORDS = {
  linear: null,
  ease: [0.25, 0.1, 0.25, 1],
  "ease-in": [0.42, 0, 1, 1],
  "ease-out": [0, 0, 0.58, 1],
  "ease-in-out": [0.42, 0, 0.58, 1],
};

const toMilliseconds = (token) =>
  token.endsWith("ms") ? parseFloat(token) : parseFloat(token) * 1000;

/** Parses the `animation` shorthand, including comma-separated lists. */
function parseAnimations(value) {
  return splitTopLevel(value.replace(/!important/g, ""), ",").map((entry) => {
    const animation = {
      name: null,
      duration: 0,
      delay: 0,
      curve: TIMING_KEYWORDS.ease,
      fill: "none",
      infinite: false,
    };
    let timesSeen = 0;

    for (const token of splitTopLevel(entry.trim(), " ")) {
      if (!token) continue;
      if (/^-?[\d.]+m?s$/.test(token)) {
        // Per the shorthand grammar the first time is the duration.
        if (timesSeen === 0) animation.duration = toMilliseconds(token);
        else animation.delay = toMilliseconds(token);
        timesSeen += 1;
      } else if (token in TIMING_KEYWORDS) {
        animation.curve = TIMING_KEYWORDS[token];
      } else if (token.startsWith("cubic-bezier(")) {
        animation.curve = token
          .slice("cubic-bezier(".length, -1)
          .split(",")
          .map(Number);
      } else if (token === "infinite") {
        animation.infinite = true;
      } else if (["both", "forwards", "backwards"].includes(token)) {
        animation.fill = token;
      } else {
        animation.name = token;
      }
    }
    return animation;
  });
}

/* --------------------------------- paths --------------------------------- */

const PATH_ARGUMENTS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Normalizes path data to absolute move / line / cubic / arc segments. */
function parsePath(d) {
  const tokens =
    d.match(/[a-zA-Z]|[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g) ?? [];
  const segments = [];
  let index = 0;
  let command = null;
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  /** Second control point of the previous curve, for `S` and `T`. */
  let previous = null;

  while (index < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[index])) {
      command = tokens[index];
      index += 1;
    } else if (command === null || command.toUpperCase() === "Z") {
      fail(`Unexpected number in path data near "${d.slice(0, 40)}…"`);
    }

    const upper = command.toUpperCase();
    const relative = command !== upper;
    const count = PATH_ARGUMENTS[upper];
    if (count === undefined) fail(`Unsupported path command "${command}"`);
    const a = tokens.slice(index, index + count).map(Number);
    if (a.length !== count || a.some(Number.isNaN)) {
      fail(`Malformed "${command}" in path data near "${d.slice(0, 40)}…"`);
    }
    index += count;

    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    let control = null;

    switch (upper) {
      case "M":
        x = ox + a[0];
        y = oy + a[1];
        startX = x;
        startY = y;
        segments.push({ type: "M", x, y });
        // Further coordinate pairs after a move are implicit line-tos.
        command = relative ? "l" : "L";
        break;
      case "L":
        segments.push({ type: "L", x0: x, y0: y, x1: ox + a[0], y1: oy + a[1] });
        x = ox + a[0];
        y = oy + a[1];
        break;
      case "H":
        segments.push({ type: "L", x0: x, y0: y, x1: ox + a[0], y1: y });
        x = ox + a[0];
        break;
      case "V":
        segments.push({ type: "L", x0: x, y0: y, x1: x, y1: oy + a[0] });
        y = oy + a[0];
        break;
      case "C":
      case "S": {
        const smooth = upper === "S";
        const c1 = smooth
          ? previous?.kind === "C"
            ? [2 * x - previous.x, 2 * y - previous.y]
            : [x, y]
          : [ox + a[0], oy + a[1]];
        const rest = smooth ? a : a.slice(2);
        const c2 = [ox + rest[0], oy + rest[1]];
        const end = [ox + rest[2], oy + rest[3]];
        segments.push({
          type: "C",
          x0: x, y0: y,
          x1: c1[0], y1: c1[1],
          x2: c2[0], y2: c2[1],
          x3: end[0], y3: end[1],
        });
        control = { kind: "C", x: c2[0], y: c2[1] };
        [x, y] = end;
        break;
      }
      case "Q":
      case "T": {
        const smooth = upper === "T";
        const q = smooth
          ? previous?.kind === "Q"
            ? [2 * x - previous.x, 2 * y - previous.y]
            : [x, y]
          : [ox + a[0], oy + a[1]];
        const rest = smooth ? a : a.slice(2);
        const end = [ox + rest[0], oy + rest[1]];
        // Exact elevation of the quadratic to a cubic.
        segments.push({
          type: "C",
          x0: x, y0: y,
          x1: x + (2 / 3) * (q[0] - x), y1: y + (2 / 3) * (q[1] - y),
          x2: end[0] + (2 / 3) * (q[0] - end[0]), y2: end[1] + (2 / 3) * (q[1] - end[1]),
          x3: end[0], y3: end[1],
        });
        control = { kind: "Q", x: q[0], y: q[1] };
        [x, y] = end;
        break;
      }
      case "A":
        segments.push({
          type: "A",
          x0: x, y0: y,
          rx: a[0], ry: a[1], rotation: a[2],
          large: a[3] !== 0, sweep: a[4] !== 0,
          x1: ox + a[5], y1: oy + a[6],
        });
        x = ox + a[5];
        y = oy + a[6];
        break;
      case "Z":
        segments.push({ type: "L", x0: x, y0: y, x1: startX, y1: startY });
        x = startX;
        y = startY;
        break;
    }
    previous = control;
  }
  return segments;
}

/** Points along an elliptical arc (SVG endpoint parameterization). */
function sampleArc(segment, steps) {
  const { x0, y0, x1, y1, rotation, large, sweep } = segment;
  let rx = Math.abs(segment.rx);
  let ry = Math.abs(segment.ry);
  if (rx === 0 || ry === 0) return [[x1, y1]];

  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x0 - x1) / 2;
  const dy = (y0 - y1) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;

  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }

  const numerator = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const denominator = rx * rx * yp * yp + ry * ry * xp * xp;
  let factor = Math.sqrt(Math.max(0, numerator / denominator));
  if (large === sweep) factor = -factor;
  const cxp = (factor * rx * yp) / ry;
  const cyp = (-factor * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x0 + x1) / 2;
  const cy = sin * cxp + cos * cyp + (y0 + y1) / 2;

  const angle = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy;
    const length = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const value = Math.acos(Math.min(1, Math.max(-1, dot / length)));
    return ux * vy - uy * vx < 0 ? -value : value;
  };
  const theta = angle(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let delta = angle(
    (xp - cxp) / rx, (yp - cyp) / ry,
    (-xp - cxp) / rx, (-yp - cyp) / ry,
  );
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;

  const points = [];
  for (let step = 1; step <= steps; step += 1) {
    const t = theta + (delta * step) / steps;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    points.push([cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
  }
  return points;
}

function cubicPoint(segment, t) {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const e = t * t * t;
  return [
    a * segment.x0 + b * segment.x1 + c * segment.x2 + e * segment.x3,
    a * segment.y0 + b * segment.y1 + c * segment.y2 + e * segment.y3,
  ];
}

/**
 * Points that bound the path. A Bézier lies inside the hull of its control
 * points, so those are a safe (slightly generous) stand-in for its extrema.
 */
function boundingPoints(d) {
  const points = [];
  for (const segment of parsePath(d)) {
    if (segment.type === "M") points.push([segment.x, segment.y]);
    else if (segment.type === "L") {
      points.push([segment.x0, segment.y0], [segment.x1, segment.y1]);
    } else if (segment.type === "C") {
      points.push(
        [segment.x0, segment.y0], [segment.x1, segment.y1],
        [segment.x2, segment.y2], [segment.x3, segment.y3],
      );
    } else {
      points.push([segment.x0, segment.y0], ...sampleArc(segment, 64));
    }
  }
  return points;
}

function pathLength(d) {
  let total = 0;
  for (const segment of parsePath(d)) {
    if (segment.type === "M") continue;
    if (segment.type === "L") {
      total += Math.hypot(segment.x1 - segment.x0, segment.y1 - segment.y0);
      continue;
    }
    const points =
      segment.type === "C"
        ? Array.from({ length: 256 }, (_, i) => cubicPoint(segment, (i + 1) / 256))
        : sampleArc(segment, 512);
    let [px, py] = [segment.x0, segment.y0];
    for (const [nx, ny] of points) {
      total += Math.hypot(nx - px, ny - py);
      [px, py] = [nx, ny];
    }
  }
  return total;
}

/** Smallest box, on a 0.1 grid, that holds every point plus the padding. */
function boxAround(points, padding) {
  if (points.length === 0) fail("Cannot bound an empty set of points.");
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const x0 = Math.floor((minX - padding) * 10) / 10;
  const y0 = Math.floor((minY - padding) * 10) / 10;
  const x1 = Math.ceil((maxX + padding) * 10) / 10;
  const y1 = Math.ceil((maxY + padding) * 10) / 10;
  return [x0, y0, x1 - x0, y1 - y0];
}

/* -------------------------------- emitting ------------------------------- */

/** A reference to a named constant in the generated module. */
class Ref {
  constructor(name) {
    this.name = name;
  }
}

const round = (value) => Number(value.toFixed(6));
const isScalar = (value) =>
  value === null || value instanceof Ref || typeof value !== "object";

function serialize(value, depth = 0) {
  if (value instanceof Ref) return value.name;
  if (value === null) return "null";
  if (typeof value === "number") return String(round(value));
  if (typeof value !== "object") return JSON.stringify(value);

  const inner = "  ".repeat(depth + 1);
  const outer = "  ".repeat(depth);

  if (Array.isArray(value)) {
    if (value.every(isScalar)) {
      const flat = `[${value.map((item) => serialize(item)).join(", ")}]`;
      if (flat.length <= 96) return flat;
    }
    const items = value.map((item) => inner + serialize(item, depth + 1));
    return `[\n${items.join(",\n")},\n${outer}]`;
  }

  const entries = Object.entries(value).filter(
    ([key, item]) => item !== undefined && !key.startsWith("_"),
  );
  if (entries.every(([, item]) => isScalar(item))) {
    const flat = `{ ${entries
      .map(([key, item]) => `${key}: ${serialize(item)}`)
      .join(", ")} }`;
    if (flat.length <= 96) return flat;
  }
  const lines = entries.map(
    ([key, item]) => `${inner}${key}: ${serialize(item, depth + 1)}`,
  );
  return `{\n${lines.join(",\n")},\n${outer}}`;
}

const constantName = (prefix, id) =>
  `${prefix}_${id
    .replace(/^p-/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toUpperCase()}`;

/* -------------------------------- compiler ------------------------------- */

/**
 * The keyframes the hand-written port implements. Each pattern captures the
 * numbers the port needs; a keyframe that stops matching means the animation
 * was redesigned and `src/features/splash` has to be revisited.
 */
const KEYFRAME_SHAPES = {
  fade: /^from\{opacity:0\}$/,
  draw: /^from\{stroke-dashoffset:1\}$/,
  stem: /^0%,([\d.]+)%\{opacity:([\d.]+)\}100%\{opacity:0\}$/,
  leaf: /^from\{opacity:0;transform:scale\(([\d.]+)\)\}$/,
  form: /^from\{opacity:0;transform:translateY\(([\d.]+)px\) scale\(([\d.]+)\)\}$/,
  wipe: /^from\{transform:translateY\(var\(--d\)\)\}$/,
  rise: /^from\{opacity:0;transform:translateY\(([\d.]+)px\)\}$/,
  settle: /^from\{transform:scale\(([\d.]+)\)\}$/,
  pass: /^from\{opacity:1;transform:translateX\(0\)\}to\{opacity:1;transform:translateX\(([\d.]+)px\)\}$/,
  loop: /^0%\{opacity:1;transform:translateX\(0\)\}([\d.]+)%\{opacity:1;transform:translateX\(([\d.]+)px\)\}[\d.]+%,100%\{opacity:0;transform:translateX\(([\d.]+)px\)\}$/,
};

/** Animations that are hidden outside their active time (`fill: none`). */
const UNFILLED_KEYFRAMES = new Set(["pass", "loop"]);

/**
 * Animations that play over the finished logo rather than building it. Every
 * other one-shot animation puts a piece of artwork in place.
 */
const FINISHING_KEYFRAMES = new Set(["settle", "pass", "loop"]);

export function compileLogoModule(svgSource) {
  const source = svgSource.replace(/\r\n?/g, "\n");
  const document = parseXml(source);
  const svg = document.children.find((node) => node.tag === "svg");
  if (!svg) fail("No <svg> root element.");
  const nodes = indexById(svg);
  const node = (id) => nodes.get(id) ?? fail(`Missing element #${id}.`);

  const styleText = source.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  if (!styleText) fail("No <style> block.");
  const styles = parseStyles(styleText);
  const rule = (selector) =>
    styles.rules.get(selector) ?? fail(`Missing CSS rule "${selector}".`);

  const [minX, minY, width, height] = svg.attrs.viewBox
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (minX !== 0 || minY !== 0) fail("The viewBox must start at 0 0.");

  /* Keyframe parameters, validated against the shapes the port expects. */
  const keyframe = {};
  for (const [name, shape] of Object.entries(KEYFRAME_SHAPES)) {
    const body = styles.keyframes.get(name);
    const match = body?.match(shape);
    if (!match) {
      fail(
        `@keyframes ${name} is ${body ? `"${body}"` : "missing"}; the port in ` +
          "src/features/splash was written for a different animation. Update " +
          "the port and KEYFRAME_SHAPES together.",
      );
    }
    keyframe[name] = match.slice(1).map(Number);
  }
  if (keyframe.loop[1] !== keyframe.pass[0] || keyframe.loop[2] !== keyframe.pass[0]) {
    fail("The reflect pass and the beam loop must travel the same distance.");
  }

  /* Named constants shared across the module. */
  const constants = [];
  const curveRefs = new Map();
  const curveRef = (curve) => {
    if (curve === null) return null;
    const key = curve.join(",");
    if (!curveRefs.has(key)) {
      const name = `CURVE_${curveRefs.size + 1}`;
      constants.push(`const ${name}: CubicBezier = ${serialize(curve)};`);
      curveRefs.set(key, new Ref(name));
    }
    return curveRefs.get(key);
  };

  let entranceDuration = 0;
  let artworkCompleteAt = 0;
  /** Records when a one-shot animation ends. */
  const noteEnd = (name, end) => {
    entranceDuration = Math.max(entranceDuration, end);
    if (!FINISHING_KEYFRAMES.has(name)) {
      artworkCompleteAt = Math.max(artworkCompleteAt, end);
    }
  };
  const toTrack = (animation, delay = animation.delay) => {
    if (!animation.infinite) noteEnd(animation.name, delay + animation.duration);
    return {
      delay,
      duration: animation.duration,
      curve: curveRef(animation.curve),
    };
  };

  /** The animation of a given keyframe name declared by a CSS rule. */
  const animationOf = (selector, name) => {
    const value = rule(selector).get("animation");
    if (!value) fail(`"${selector}" declares no animation.`);
    const animation = parseAnimations(value).find((item) => item.name === name);
    if (!animation) fail(`"${selector}" does not run @keyframes ${name}.`);
    const expectedFill = UNFILLED_KEYFRAMES.has(name) ? "none" : "both";
    if (animation.fill !== expectedFill) {
      fail(`"${selector}" must use fill-mode ${expectedFill} for ${name}.`);
    }
    return animation;
  };
  const track = (selector, name) => toTrack(animationOf(selector, name));

  /* Gradients and reusable shapes from <defs>. */
  const gradientRefs = new Map();
  const shapeRefs = new Map();
  const shapeData = new Map();

  const stopsOf = (gradient) =>
    gradient.children
      .filter((child) => child.tag === "stop")
      .map((stop) => ({
        offset: Number(stop.attrs.offset),
        color: stop.attrs["stop-color"],
        opacity:
          stop.attrs["stop-opacity"] === undefined
            ? undefined
            : Number(stop.attrs["stop-opacity"]),
      }));

  const visitDefs = (parent) => {
    for (const child of parent.children) {
      const { id } = child.attrs;
      if (child.tag === "linearGradient" || child.tag === "radialGradient") {
        const userSpace = child.attrs.gradientUnits === "userSpaceOnUse";
        const number = (name, fallback) => Number(child.attrs[name] ?? fallback);
        const definition =
          child.tag === "linearGradient"
            ? {
                kind: "linear",
                id,
                userSpace,
                x1: number("x1", 0),
                y1: number("y1", 0),
                x2: number("x2", 1),
                y2: number("y2", 0),
                stops: stopsOf(child),
              }
            : {
                kind: "radial",
                id,
                userSpace,
                cx: number("cx", 0.5),
                cy: number("cy", 0.5),
                r: number("r", 0.5),
                stops: stopsOf(child),
              };
        const name = constantName("GRADIENT", id);
        constants.push(`const ${name}: GradientDef = ${serialize(definition)};`);
        gradientRefs.set(id, new Ref(name));
      } else if (child.tag === "path" && id) {
        const name = constantName("SHAPE", id);
        constants.push(`const ${name} =\n  ${JSON.stringify(child.attrs.d)};`);
        shapeRefs.set(id, new Ref(name));
        shapeData.set(id, child.attrs.d);
      }
    }
  };
  visitDefs(svg.children.find((child) => child.tag === "defs") ?? fail("No <defs>."));

  const gradientOf = (paint) => {
    const id = paint?.match(/^url\(#(.+)\)$/)?.[1];
    if (!id) return null;
    return gradientRefs.get(id) ?? fail(`Unknown gradient #${id}.`);
  };

  /* Paint operations. */
  const toPaint = (element) => {
    let d;
    let raw;
    if (element.tag === "use") {
      const id = (element.attrs["xlink:href"] ?? element.attrs.href ?? "").slice(1);
      d = shapeRefs.get(id) ?? fail(`<use> references unknown shape #${id}.`);
      raw = shapeData.get(id);
    } else if (element.tag === "path") {
      d = element.attrs.d;
      raw = d;
    } else {
      fail(`Cannot paint <${element.tag}>.`);
    }

    // Presentation attributes win over nothing; classes fill the gaps.
    const declared = new Map();
    for (const name of (element.attrs.class ?? "").split(/\s+/).filter(Boolean)) {
      for (const [property, value] of styles.rules.get(`.${name}`) ?? []) {
        declared.set(property, value);
      }
    }
    const read = (property) => element.attrs[property] ?? declared.get(property);
    const numeric = (property) =>
      read(property) === undefined ? undefined : Number(read(property));

    let offset;
    if (element.attrs.transform) {
      const match = element.attrs.transform.match(
        /^translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)$/,
      );
      if (!match) fail(`Unsupported transform "${element.attrs.transform}".`);
      offset = [Number(match[1]), Number(match[2])];
    }

    const fill = read("fill");
    return {
      d,
      fill: fill === "none" ? undefined : fill,
      fillOpacity: numeric("fill-opacity"),
      stroke: read("stroke"),
      strokeOpacity: numeric("stroke-opacity"),
      strokeWidth: numeric("stroke-width"),
      roundJoin: read("stroke-linejoin") === "round" ? true : undefined,
      offset,
      _raw: raw,
    };
  };

  const paintsOf = (elements) =>
    elements.filter((element) => element.tag !== "g").map(toPaint);

  const boundsOf = (paints) =>
    boxAround(
      paints.flatMap((paint) =>
        boundingPoints(paint._raw).map(([x, y]) => [
          x + (paint.offset?.[0] ?? 0),
          y + (paint.offset?.[1] ?? 0),
        ]),
      ),
      ARTWORK_PADDING,
    );

  const gradientsOf = (paints) => [
    ...new Set(
      paints
        .flatMap((paint) => [gradientOf(paint.fill), gradientOf(paint.stroke)])
        .filter(Boolean),
    ),
  ];

  const artworkOf = (paints) => ({
    box: boundsOf(paints),
    gradients: gradientsOf(paints),
    paints,
  });

  /* Mask strokes that are drawn on. */
  const maskIdOf = (element) =>
    element.attrs.mask?.match(/^url\(#(.+)\)$/)?.[1] ??
    fail(`<${element.tag} id="${element.attrs.id}"> has no mask.`);

  const maskRule = rule(".mk");
  if (maskRule.get("stroke") !== "#fff" || maskRule.get("stroke-dasharray") !== "1") {
    fail("Mask strokes (.mk) must be white and dashed over their full length.");
  }

  const strokeRevealOf = (maskId) => {
    const strokes = node(maskId).children.filter((child) => hasClass(child, "mk"));
    if (strokes.length === 0) fail(`#${maskId} has no .mk strokes.`);
    return {
      maskId,
      track: track(`#${maskId} .mk`, "draw"),
      strokes: strokes.map((stroke) => {
        if (stroke.attrs.pathLength !== "1") {
          fail(`Mask strokes in #${maskId} must declare pathLength="1".`);
        }
        return {
          d: stroke.attrs.d,
          width: Number(stroke.attrs["stroke-width"]),
          length: pathLength(stroke.attrs.d),
        };
      }),
    };
  };

  /** `<g id><g mask>…</g></g>`: a fade on the outer group, a reveal inside. */
  const revealedTextOf = (id) => {
    const masked = node(id).children[0];
    return {
      art: artworkOf(paintsOf(masked.children)),
      reveal: strokeRevealOf(maskIdOf(masked)),
      fade: track(`#${id}`, "fade"),
    };
  };

  /* Wheat. */
  const stemRule = rule(".stem");
  const leafAnimation = animationOf(".lf", "leaf");

  const wheatSideOf = (id) => {
    const group = node(id);
    const stem = group.children.find((child) => hasClass(child, "stem"));
    const leafGroup = group.children.find((child) => child.tag === "g");
    if (!stem || !leafGroup) fail(`#${id} must hold a stem and a leaf group.`);
    if (stem.attrs.pathLength !== "1") fail(`The stem of #${id} needs pathLength="1".`);

    const fill = leafGroup.attrs.fill;
    return {
      stem: {
        d: stem.attrs.d,
        length: pathLength(stem.attrs.d),
        box: boxAround(
          boundingPoints(stem.attrs.d),
          Number(stemRule.get("stroke-width")) / 2 + ARTWORK_PADDING,
        ),
      },
      fill,
      gradient: gradientOf(fill) ?? fail(`Leaves of #${id} need a gradient fill.`),
      leaves: leafGroup.children.map((leaf) => {
        const style = inlineStyle(leaf);
        const origin = (style.get("transform-origin") ?? "").match(
          /^(-?[\d.]+)px (-?[\d.]+)px$/,
        );
        const delay = style.get("animation-delay");
        if (!hasClass(leaf, "lf") || !origin || !delay) {
          fail(`Every leaf of #${id} needs .lf, a delay and a transform-origin.`);
        }
        const delayMs = toMilliseconds(delay);
        noteEnd(leafAnimation.name, delayMs + leafAnimation.duration);
        return {
          d: leaf.attrs.d,
          // Leaves only ever scale down from their final size, so the padding
          // just has to cover antialiasing.
          box: boxAround(boundingPoints(leaf.attrs.d), 1),
          delay: delayMs,
          origin: [Number(origin[1]), Number(origin[2])],
        };
      }),
    };
  };

  /* Ruby and amber. */
  const originOf = (id) => {
    const match = (rule(`#${id}`).get("transform-origin") ?? "").match(
      /^(-?[\d.]+)px (-?[\d.]+)px$/,
    );
    return match
      ? [Number(match[1]), Number(match[2])]
      : fail(`#${id} needs a transform-origin in px.`);
  };

  const gemOf = (id) => {
    const masked = node(id).children[0];
    const glassGroup = masked.children.find((child) => child.tag === "g");
    if (!glassGroup) fail(`#${id} has no glass group.`);
    const base = paintsOf(masked.children);
    const glass = paintsOf(glassGroup.children);

    const maskId = maskIdOf(masked);
    const rect = node(maskId).children.find((child) => hasClass(child, "wp"));
    const distance = rect && inlineStyle(rect).get("--d")?.match(/^(-?[\d.]+)px$/);
    if (!rect || !distance) fail(`#${maskId} needs a .wp rectangle with --d.`);

    return {
      art: {
        box: boundsOf([...base, ...glass]),
        gradients: gradientsOf([...base, ...glass]),
        paints: base,
      },
      glass: { paints: glass, fade: track(`#${glassGroup.attrs.id}`, "fade") },
      origin: originOf(id),
      form: track(`#${id}`, "form"),
      wipe: {
        maskId,
        track: track(`#${maskId} .wp`, "wipe"),
        rect: ["x", "y", "width", "height"].map((name) => Number(rect.attrs[name])),
        distance: Number(distance[1]),
        gradient: gradientOf(rect.attrs.fill) ?? fail(`#${maskId} needs a gradient.`),
      },
    };
  };

  /* Lettering. */
  const riseAnimation = animationOf(".lt", "rise");
  const letters = node("afda-lettering").children.map((group) => {
    const delay = inlineStyle(group).get("animation-delay");
    if (!hasClass(group, "lt") || !delay) fail("Every letter needs .lt and a delay.");
    const delayMs = toMilliseconds(delay);
    noteEnd(riseAnimation.name, delayMs + riseAnimation.duration);
    return { art: artworkOf(paintsOf(group.children)), delay: delayMs };
  });

  /* Glass highlight. */
  const highlight = node("glass-highlight");
  const clipId = highlight.attrs["clip-path"]?.match(/^url\(#(.+)\)$/)?.[1];
  const rotated = highlight.children[0];
  const rotation = rotated?.attrs.transform?.match(
    /^rotate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)$/,
  );
  if (!clipId || !rotation) fail("#glass-highlight needs a clip-path and a rotated group.");

  const bandOf = (id) =>
    ["x", "y", "width", "height"].map((name) => Number(node(id).attrs[name]));
  const band = bandOf("reflect");
  if (band.join() !== bandOf("beam").join()) {
    fail("#reflect and #beam must share one geometry.");
  }
  if (node("reflect").attrs.fill !== node("beam").attrs.fill) {
    fail("#reflect and #beam must share one fill.");
  }

  // How far the band travels before its leading edge first meets artwork:
  // the nearest silhouette point along the sweep, in the rotated frame. Hull
  // points make this an underestimate, which is the safe direction.
  const sweepAngle = (Number(rotation[1]) * Math.PI) / 180;
  const pivot = [Number(rotation[2]), Number(rotation[3])];
  const silhouetteIds = node(clipId).children.map((use) =>
    (use.attrs["xlink:href"] ?? use.attrs.href ?? "").slice(1),
  );
  let nearest = Infinity;
  for (const id of silhouetteIds) {
    const d = shapeData.get(id) ?? fail(`Clip path references unknown #${id}.`);
    for (const [x, y] of boundingPoints(d)) {
      const along =
        pivot[0] +
        (x - pivot[0]) * Math.cos(sweepAngle) +
        (y - pivot[1]) * Math.sin(sweepAngle);
      nearest = Math.min(nearest, along);
    }
  }
  const contactDistance = nearest - (band[0] + band[2]);
  if (!(contactDistance > 0)) {
    fail("The highlight band must start clear of the artwork.");
  }

  // Multi-step keyframes apply the timing function to each step separately;
  // the port only implements that for `linear`, where it makes no difference.
  const beamAnimation = animationOf("#beam", "loop");
  if (!beamAnimation.infinite) fail("The beam loop must be infinite.");
  if (beamAnimation.curve !== null) fail("The beam loop must be linear.");
  if (animationOf(".stem", "stem").curve !== null) {
    fail("The stem fade must be linear.");
  }

  const ribbon = node("ribbon");
  const reducedMotion = [...styles.media]
    .find(([query]) => query.includes("prefers-reduced-motion"))?.[1]
    .get("#logo")
    ?.get("animation");
  const reducedFade = reducedMotion && parseAnimations(reducedMotion)[0];
  if (!reducedFade || reducedFade.name !== "fade") {
    fail("Expected a reduced-motion rule that fades #logo in.");
  }

  const logo = {
    viewBox: { width, height },
    background:
      rule("svg").get("background") ?? fail("The svg rule needs a background."),
    entranceDuration: 0,
    artworkCompleteAt: 0,
    reducedMotionFade: {
      delay: reducedFade.delay,
      duration: reducedFade.duration,
      curve: curveRef(reducedFade.curve),
    },
    halo: {
      gradient:
        gradientOf(node("halo").attrs.fill) ?? fail("#halo needs a gradient."),
      fade: track("#halo", "fade"),
    },
    settle: {
      track: track("#logo", "settle"),
      fromScale: keyframe.settle[0],
      origin: originOf("logo"),
    },
    ribbon: {
      art: artworkOf(paintsOf(ribbon.children)),
      reveal: strokeRevealOf(maskIdOf(ribbon)),
    },
    wheat: {
      sides: [wheatSideOf("wheat-left"), wheatSideOf("wheat-right")],
      stem: {
        color: stemRule.get("stroke"),
        width: Number(stemRule.get("stroke-width")),
        opacity: keyframe.stem[1],
        holdFraction: keyframe.stem[0] / 100,
        draw: track(".stem", "draw"),
        fade: track(".stem", "stem"),
      },
      leaf: {
        duration: leafAnimation.duration,
        curve: curveRef(leafAnimation.curve),
        fromScale: keyframe.leaf[0],
      },
      whole: {
        art: artworkOf(paintsOf(node("wheat-whole").children)),
        fade: track("#wheat-whole", "fade"),
      },
      glass: {
        art: artworkOf(paintsOf(node("wheat-glass").children)),
        fade: track("#wheat-glass", "fade"),
      },
    },
    gems: [gemOf("ruby"), gemOf("amber")],
    gemForm: { fromScale: keyframe.form[1], fromTranslateY: keyframe.form[0] },
    texts: ["text-top", "text-left", "text-right"].map(revealedTextOf),
    lettering: {
      duration: riseAnimation.duration,
      curve: curveRef(riseAnimation.curve),
      fromTranslateY: keyframe.rise[0],
      letters,
    },
    ribbonText: revealedTextOf("ribbon-text"),
    glass: {
      silhouettes: silhouetteIds.map((id) => shapeRefs.get(id)),
      shine:
        gradientOf(node("reflect").attrs.fill) ?? fail("#reflect needs a gradient."),
      band,
      rotation: Number(rotation[1]),
      pivot,
      distance: keyframe.pass[0],
      contactDistance,
      reflect: track("#reflect", "pass"),
      beam: {
        track: toTrack(beamAnimation),
        sweepFraction: keyframe.loop[0] / 100,
      },
    },
  };
  if (rule(".stem").get("stroke-linecap") !== "round") {
    fail("The port draws stems with round caps; .stem no longer asks for them.");
  }
  logo.entranceDuration = entranceDuration;
  logo.artworkCompleteAt = artworkCompleteAt;

  return [
    "/* eslint-disable */",
    "/**",
    " * AUTO-GENERATED by `scripts/generate-splash-logo.mjs` from",
    " * `assets/icons/afda-logo-animated.svg`. Do not edit by hand: change the",
    " * SVG and run `npm run generate:splash`.",
    " */",
    'import type { CubicBezier, GradientDef, LogoData } from "../types";',
    "",
    constants.join("\n\n"),
    "",
    `export const AFDA_LOGO: LogoData = ${serialize(logo)};`,
    "",
  ].join("\n");
}

/* ---------------------------------- CLI ---------------------------------- */

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const output = compileLogoModule(readFileSync(SOURCE_URL, "utf8"));
  if (process.argv.includes("--check")) {
    const current = readFileSync(TARGET_URL, "utf8").replace(/\r\n?/g, "\n");
    if (current !== output) {
      console.error("The generated splash logo is stale. Run `npm run generate:splash`.");
      process.exit(1);
    }
    console.log("The generated splash logo is up to date.");
  } else {
    writeFileSync(TARGET_URL, output);
    console.log(`Wrote ${TARGET_URL.pathname} (${output.length} characters).`);
  }
}
