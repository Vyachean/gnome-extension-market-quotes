import type { PollTimer } from "../../src/poll-timers.js";

/** Test-only timer driven by an explicit virtual clock; no GLib source is created. */
export function controlledTimer(
  now: () => number,
): PollTimer & { advanceTo: (time: number) => void } {
  let nextId = 1;
  const jobs = new Map<number, { at: number; callback: () => void }>();
  return {
    add: (delay, callback) => {
      const id = nextId;
      nextId += 1;
      jobs.set(id, { at: now() + delay, callback });
      return id;
    },
    advanceTo: (time) => {
      let steps = 0;
      for (;;) {
        let due: [number, { at: number; callback: () => void }] | undefined;
        for (const entry of jobs.entries()) {
          if (entry[1].at <= time && (due === undefined || entry[1].at < due[1].at)) {
            due = entry;
          }
        }
        if (due === undefined) {
          return;
        }
        steps += 1;
        if (steps > 30) {
          throw new Error("Fake timer iteration bound exceeded");
        }
        jobs.delete(due[0]);
        due[1].callback();
      }
    },
    remove: (id) => {
      jobs.delete(id);
    },
  };
}
