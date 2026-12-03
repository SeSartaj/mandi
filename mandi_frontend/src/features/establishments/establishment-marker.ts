import pharmacy from "@/assets/map-markers/pharmacy.svg?raw";
import wholesaler from "@/assets/map-markers/wholesaler.svg?raw";
import importer from "@/assets/map-markers/importer.svg?raw";
import factory from "@/assets/map-markers/factory.svg?raw";
import hospital from "@/assets/map-markers/hospital.svg?raw";
import clinic from "@/assets/map-markers/clinic.svg?raw";
import fallback from "@/assets/map-markers/default.svg?raw";

const markerSvgs: Record<string, string> = {
  pharmacy,
  wholesaler,
  importer,
  factory,
  hospital,
  clinic,
};

export function setEstablishmentMarkerSelected(element: HTMLElement, selected: boolean) {
  element.setAttribute("data-selected", String(selected));
  element.setAttribute("aria-current", selected ? "location" : "false");
  element.style.zIndex = selected ? "5" : "1";
}

export function createEstablishmentMarker(kind: string, name: string, selected = false) {
  const button = document.createElement("div");
  button.setAttribute("role", "button");
  button.tabIndex = 0;
  button.className = "establishment-map-marker";
  button.setAttribute("aria-label", name);
  button.title = name;
  setEstablishmentMarkerSelected(button, selected);
  // Handle keydown so Enter/Space activate exactly once, including browsers
  // that do not dispatch the legacy keypress event used by MapLibre.
  button.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      button.click();
    }
  });
  // Only checked-in SVG assets enter the markup; record data stays in attributes.
  button.innerHTML = Object.hasOwn(markerSvgs, kind) ? markerSvgs[kind] : fallback;
  button.querySelector("svg")?.setAttribute("aria-hidden", "true");
  return button;
}
