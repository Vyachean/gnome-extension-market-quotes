export const symbols = {
  down: "▼",
  error: "⚠",
  refresh: "⟳",
  unchanged: " ",
  up: "▲",
};

export const MAX_ERROR_LENGTH = 512;

export function direction(previous: number, current: number): string {
  if (previous > current) {
    return symbols.down;
  }
  if (previous < current) {
    return symbols.up;
  }
  return symbols.unchanged;
}
