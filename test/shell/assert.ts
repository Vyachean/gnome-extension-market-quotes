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
