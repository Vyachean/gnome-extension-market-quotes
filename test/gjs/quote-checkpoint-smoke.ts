import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { makeClockStamp, type Checkpoint } from "../../src/quote-checkpoint-model.js";

const root = GLib.build_filenamev([
  GLib.get_home_dir(),
  `market-quotes-checkpoint-${GLib.uuid_string_random()}`,
]);
GLib.mkdir_with_parents(root, 0o700);
GLib.setenv("XDG_CACHE_HOME", root, true);
const { readCheckpoint, writeCheckpoint } = await import("../../src/quote-checkpoint.js");
const now = Date.now();
const checkpoint: Checkpoint = {
  bootId: null,
  entries: [
    {
      attempted: null,
      completed: null,
      cooldownUntil: null,
      key: JSON.stringify(["BTC", "USD"]),
      provider: "fixture",
      quotes: [
        {
          key: JSON.stringify(["BTC", "USD"]),
          prices: [{ date: now, value: 42.5 }],
          receivedAt: makeClockStamp(now, null),
          stale: false,
          url: "https://fixture.example/price",
        },
      ],
      rateLimitUntil: null,
      serverCooldownUntil: null,
      url: "https://fixture.example/price",
    },
  ],
  version: 1,
};

await writeCheckpoint(checkpoint);
const restored = await readCheckpoint();
if (
  restored === undefined ||
  restored.entries[0]?.key !== checkpoint.entries[0]?.key ||
  restored.entries[0]?.quotes[0]?.prices[0]?.value !== 42.5
)
  throw new Error("checkpoint roundtrip mismatch");
const directory = Gio.File.new_for_path(`${root}/market-quotes`);
directory.set_attribute_uint32("unix::mode", 0o755, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
if ((await readCheckpoint()) !== undefined) throw new Error("public checkpoint directory accepted");
directory.set_attribute_uint32("unix::mode", 0o700, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
const file = directory.get_child("quote-state-v1.json");
file.delete(null);
Gio.File.new_for_path(`${root}/market-quotes/quote-state-v1.json`).make_symbolic_link(
  "/etc/passwd",
  null,
);
if ((await readCheckpoint()) !== undefined) throw new Error("checkpoint symlink accepted");
const cancelled = new Gio.Cancellable();
cancelled.cancel();
await writeCheckpoint(checkpoint, cancelled);
if ((await readCheckpoint()) !== undefined) throw new Error("cancelled write created checkpoint");
print("QUOTE_CHECKPOINT_SMOKE_OK");
