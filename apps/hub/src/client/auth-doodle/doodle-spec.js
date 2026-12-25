export const doodles = [
  { id: "silk", name: "Silk", mode: 1 },
  { id: "silk-folds", name: "Silk folds", mode: 2 },
  { id: "silk-sheen", name: "Silk sheen", mode: 3 },
  { id: "silk-veil", name: "Silk veil", mode: 4 },
  { id: "silk-braid", name: "Silk braid", mode: 5 },
  { id: "caustics", name: "Caustics", mode: 6 },
  { id: "caustic-glass", name: "Caustic glass", mode: 7 },
  { id: "caustic-ripples", name: "Caustic ripples", mode: 8 },
  { id: "caustic-tide", name: "Caustic tide", mode: 9 },
  { id: "caustic-deep", name: "Deep water", mode: 10 },
];
// Flexoki accents by Steph Ango: https://stephango.com/flexoki (MIT).
const flexoki = [
  "D14D41",
  "DA702C",
  "D0A215",
  "879A39",
  "3AA99F",
  "4385BE",
  "8B7EC8",
  "CE5D97",
];
const flexokiNames = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "magenta",
];
const rgbHex = (hex) =>
  [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
export function paletteForDay(day = new Date().toISOString().slice(0, 10)) {
  const serial = Math.floor(Date.parse(day + "T00:00:00Z") / 86400000) || 0;
  const index = ((serial % 8) + 8) % 8;
  const offsets = [0, 3, 5];
  return {
    id: "flexoki-" + index,
    name:
      "Flexoki · " +
      offsets.map((offset) => flexokiNames[(index + offset) % 8]).join(" / "),
    accent: [0.53, 0.54, 0.55],
    secondary: [0.72, 0.73, 0.74],
    streaks: offsets.map((offset) => rgbHex(flexoki[(index + offset) % 8])),
  };
}
const parameterSpec = {
  color: { label: "Color strength", min: 0, max: 2, step: 0.01, value: 0.8 },
  saturation: {
    label: "Saturation",
    min: 0,
    max: 2.5,
    step: 0.01,
    value: 1.25,
  },
  iridescence: { label: "Iridescence", min: 0, max: 3, step: 0.01, value: 1 },
  contrast: { label: "Contrast", min: 0.5, max: 2, step: 0.01, value: 1 },
  speed: { label: "Motion speed", min: 0, max: 3, step: 0.01, value: 1 },
  scale: { label: "Pattern scale", min: 0.5, max: 2, step: 0.01, value: 1 },
};
export function doodleParameters(value = {}) {
  return Object.fromEntries(
    Object.entries(parameterSpec).map(([key, spec]) => [
      key,
      typeof value?.[key] === "number" && Number.isFinite(value[key])
        ? Math.min(spec.max, Math.max(spec.min, value[key]))
        : spec.value,
    ]),
  );
}
export function doodleSeed(id, day) {
  let state = 2166136261;
  for (const char of `${id}/${day}`)
    state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return (state >>> 0) / 4294967296;
}
