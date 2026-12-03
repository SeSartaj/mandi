/**
 * Minimal Node ESM loader that strips TypeScript types with Babel, which the
 * project already depends on through Expo. It exists so the pure theme
 * utilities can be exercised from plain Node without adding a test framework.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import babel from "@babel/core";

const TS_EXTENSION = /\.tsx?$/;
const HAS_EXTENSION = /\.[cm]?[jt]sx?$/;

/** React Native only packages that need an in-process stand-in under Node. */
const STUBS = {
  "@react-native-async-storage/async-storage": "./stubs/async-storage.mjs",
};

export async function resolve(specifier, context, nextResolve) {
  const stub = STUBS[specifier];
  if (stub) {
    return nextResolve(stub, { ...context, parentURL: import.meta.url });
  }

  if (specifier.startsWith(".") && !HAS_EXTENSION.test(specifier)) {
    try {
      return await nextResolve(`${specifier}.ts`, context);
    } catch {
      return nextResolve(specifier, context);
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (!TS_EXTENSION.test(new URL(url).pathname)) {
    return nextLoad(url, context);
  }

  const filename = fileURLToPath(url);
  const transformed = babel.transformSync(readFileSync(filename, "utf8"), {
    filename,
    configFile: false,
    babelrc: false,
    sourceType: "module",
    presets: [
      ["@babel/preset-typescript", { allExtensions: true, isTSX: filename.endsWith(".tsx") }],
    ],
  });

  return { format: "module", source: transformed.code, shortCircuit: true };
}
