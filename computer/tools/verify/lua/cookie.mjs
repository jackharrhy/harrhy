import assert from "node:assert/strict";

// Probe the biscuit fill away from the printed glyph and cursor.
// Use the observed 1600x900 focus viewport, independent of control events.
export const probes = Array.from({ length: 35 }, (_, i) => [
  Math.round(195 + ((199 + 39 * (i % 7)) * 1210) / 480),
  Math.round(22.5 + ((54 + 39 * Math.floor(i / 7)) * 855) / 270),
]);

export function checkSquares(samples, expected) {
  const marks = samples
    .map(([red, green]) => (red < 165 ? " " : green < 130 ? "P" : "*"))
    .join("");
  assert.deepEqual(marks.match(/.{7}/g), expected);
}

export function checkCookie(pixels, expected) {
  assert.equal(pixels.length, 1600 * 900 * 4);
  checkSquares(
    probes.map(([x, y]) => {
      const i = 4 * (1600 * y + x);
      return [pixels[i + 2], pixels[i + 1]];
    }),
    expected,
  );
}
export const start = ["P******", "*******", "*******", "*******", "*******"];
export const firstBite = [
  "P******",
  "*******",
  "****   ",
  "****   ",
  "****   ",
];
export const secondBite = [
  "P******",
  "*******",
  "****   ",
  "**     ",
  "**     ",
];
