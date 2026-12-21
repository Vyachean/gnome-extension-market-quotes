// Clutter modifier masks and XKB keycodes, kept independent of GI for Node tests.
const BINARY_BASE = 2;
const SHIFT = 1;
const CONTROL = 4;
const ALT = 8;
const SUPER = 67_108_864;
const LOWER_A = 97;
const UPPER_A = 65;
const PHYSICAL_A = 38;

function hasMask(state: number, mask: number): boolean {
  return Math.floor(state / mask) % BINARY_BASE === 1;
}

export function isSelectAllChord(state: number, keyval: number, keycode: number): boolean {
  return (
    hasMask(state, CONTROL) &&
    !hasMask(state, SHIFT) &&
    !hasMask(state, ALT) &&
    !hasMask(state, SUPER) &&
    (keyval === LOWER_A || keyval === UPPER_A || keycode === PHYSICAL_A)
  );
}
