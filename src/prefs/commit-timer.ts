import GLib from "gi://GLib";

/** One bounded GLib source: scheduling again replaces the pending callback; cancel removes it. */
export function createCommitTimer(
  delayMs: number,
  callback: () => void,
): { cancel: () => void; schedule: () => void } {
  let source: number | undefined;
  const cancel = (): void => {
    if (source !== undefined) {
      GLib.source_remove(source);
      source = undefined;
    }
  };
  const schedule = (): void => {
    cancel();
    source = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
      source = undefined;
      callback();
      return GLib.SOURCE_REMOVE;
    });
  };
  return { cancel, schedule };
}
