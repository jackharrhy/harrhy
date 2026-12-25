export function humanBytes(size: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = size,
    index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  const tenths = value * 10,
    lower = Math.floor(tenths);
  const rounded =
    tenths - lower === 0.5 ? lower + (lower % 2) : Math.round(tenths);
  return `${index ? (rounded / 10).toFixed(1) : Math.trunc(value)} ${units[index]}`;
}
