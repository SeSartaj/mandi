import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import { pressTab } from "../src/features/navigation/lib/tab-events.ts";

const route = { key: "medicines-key", name: "(medicines)", params: { filter: "approved" } };

for (const sdk of [57, 58]) {
  for (const scenario of ["switch", "prevented", "reselect"]) {
    test(`SDK ${sdk}: ${scenario} preserves tab event semantics`, () => {
      const events = [];
      const navigations = [];
      const emitter = { emit: (event) => {
        events.push(event);
        return { defaultPrevented: scenario === "prevented" };
      } };
      const api = sdk === 57
        ? { navigation: { ...emitter, navigate: (...args) => navigations.push(args) } }
        : { emitter, navigateToTab: (...args) => navigations.push(args) };

      pressTab(api, route, scenario === "reselect");

      assert.deepEqual(events, [{ type: "tabPress", target: route.key, canPreventDefault: true }]);
      assert.deepEqual(navigations, scenario !== "switch" ? [] : sdk === 57
        ? [[route.name, route.params]] : [[route.key]]);
    });
  }
}

for (const initiallyVisible of [false, true]) {
  test(`keyboard hook initializes with its receiver and tracks visibility (initially ${initiallyVisible})`, () => {
    const effects = [];
    const listeners = new Map();
    let visible;
    const keyboard = {
      _currentlyShowing: initiallyVisible ? {} : undefined,
      isVisible() {
        assert.equal(this, keyboard);
        return !!this._currentlyShowing;
      },
      addListener(event, listener) {
        listeners.set(event, listener);
        return { remove: () => listeners.delete(event) };
      },
    };
    const react = {
      useState(initializer) {
        visible = typeof initializer === "function" ? initializer() : initializer;
        return [visible, (next) => { visible = next; }];
      },
      useEffect(effect) { effects.push(effect); },
    };
    const source = readFileSync(new URL("../src/features/navigation/hooks/use-keyboard-visible.ts", import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    runInNewContext(outputText, {
      exports,
      require(name) {
        if (name === "react") return react;
        if (name === "react-native") return { Keyboard: keyboard };
        throw new Error(`Unexpected hook dependency: ${name}`);
      },
    });

    assert.equal(exports.useKeyboardVisible(), initiallyVisible);
    const cleanup = effects[0]();
    listeners.get("keyboardDidShow")();
    assert.equal(visible, true);
    listeners.get("keyboardDidHide")();
    assert.equal(visible, false);
    cleanup();
    assert.equal(listeners.size, 0);
  });
}
