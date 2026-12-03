import type { TabEventApi, TabEventEmitter } from "../types";

export function getTabEmitter(api: TabEventApi): TabEventEmitter {
  return "navigation" in api ? api.navigation : api.emitter;
}

export function pressTab(
  api: TabEventApi,
  route: { key: string; name: string; params?: object },
  focused: boolean,
): void {
  const event = getTabEmitter(api).emit({ type: "tabPress", target: route.key, canPreventDefault: true });
  const prevented = event !== null && typeof event === "object"
    && "defaultPrevented" in event && event.defaultPrevented === true;
  if (focused || prevented) return;
  if ("navigation" in api) api.navigation.navigate(route.name, route.params);
  else api.navigateToTab(route.key);
}
