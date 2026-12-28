export function assert(condition: boolean, description: string): asserts condition {
  if (!condition) {
    throw new Error(description);
  }
}

export function assertRefreshAction(labels: readonly string[]): void {
  const index = labels.indexOf("Refresh now");
  assert(
    index !== -1 && index < labels.indexOf("Settings"),
    "Native menu is missing or misorders Refresh now",
  );
}

export function readExtensionStates(value: unknown): { active: number; inactive: number } {
  if (
    typeof value !== "object" ||
    value === null ||
    !("ACTIVE" in value) ||
    !("INACTIVE" in value) ||
    typeof value.ACTIVE !== "number" ||
    typeof value.INACTIVE !== "number"
  ) {
    throw new TypeError("GNOME 51 extension states unavailable");
  }
  return { active: value.ACTIVE, inactive: value.INACTIVE };
}
