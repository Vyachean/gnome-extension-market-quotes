import Gio from "gi://Gio";
import { timeoutAdd, timeoutRemove } from "./timeouts.js";

interface Deadline {
  readonly cancellable: Gio.Cancellable;
  readonly expired: () => boolean;
  readonly dispose: () => void;
}

/** A request owns its deadline; expiry must not cancel other provider requests. */
export function createDeadline(parent: Gio.Cancellable | null, milliseconds: number): Deadline {
  const cancellable = new Gio.Cancellable();
  let expired = false;
  let disposed = false;
  const connection = parent?.connect(() => {
    cancellable.cancel();
  });
  const source = timeoutAdd(milliseconds, () => {
    expired = true;
    cancellable.cancel();
  });

  return {
    cancellable,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      timeoutRemove(source);
      if (parent !== null && connection !== undefined && connection !== 0) {
        parent.disconnect(connection);
      }
    },
    expired: () => expired,
  };
}
