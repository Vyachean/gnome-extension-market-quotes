import Gio from "gi://Gio";
import GLib from "gi://GLib";
import {
  encodeCheckpoint,
  makeClockStamp,
  MAX_CHECKPOINT_BYTES,
  type Checkpoint,
} from "../../src/quote-checkpoint-model.js";

const URL = "https://fixture.example/price";
const PAIR_KEY = JSON.stringify(["BTC", "USD"]);
const PRIVATE_FILE_MODE = 0o600;
const PUBLIC_DIRECTORY_MODE = 0o755;
const PRIVATE_DIRECTORY_MODE = 0o700;
const GROUP_READABLE_FILE_MODE = 0o640;
const WORLD_WRITABLE_ROOT_MODE = 0o757;
const WORLD_READABLE_FILE_MODE = 0o644;
const MODE_BITS = 0o1000;

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function sampleCheckpoint(now: number, value = 42.5): Checkpoint {
  return {
    bootId: null,
    entries: [
      {
        attempted: null,
        completed: null,
        cooldownUntil: null,
        key: PAIR_KEY,
        provider: "fixture",
        quotes: [
          {
            key: PAIR_KEY,
            prices: [{ date: now, value }],
            receivedAt: makeClockStamp(now, null),
            stale: false,
            url: URL,
          },
        ],
        rateLimitUntil: null,
        serverCooldownUntil: null,
        url: URL,
      },
    ],
    version: 1,
  };
}

function encoded(checkpoint: Checkpoint): Uint8Array {
  const bytes = encodeCheckpoint(checkpoint);
  assert(bytes !== undefined, "fixture checkpoint failed validation");
  return bytes;
}

/** Test-only synchronous fixture write; the file is private before any bytes are read. */
function writeRaw(path: string, bytes: Uint8Array): void {
  Gio.File.new_for_path(path).replace_contents(
    bytes,
    null,
    false,
    Gio.FileCreateFlags.PRIVATE,
    null,
  );
}

function setMode(path: string, mode: number): void {
  Gio.File.new_for_path(path).set_attribute_uint32(
    "unix::mode",
    mode,
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
}

function removeTree(file: Gio.File): void {
  const info = file.query_info("standard::type", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
  if (info.get_file_type() === Gio.FileType.DIRECTORY) {
    const children = file.enumerate_children(
      "standard::name",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      null,
    );
    for (let child = children.next_file(null); child !== null; child = children.next_file(null)) {
      removeTree(file.get_child(child.get_name()));
    }
    children.close(null);
  }
  file.delete(null);
}

function removeIfPresent(path: string): void {
  const file = Gio.File.new_for_path(path);
  if (file.query_exists(null)) {
    removeTree(file);
  }
}

function readText(path: string): string {
  const [, contents] = Gio.File.new_for_path(path).load_contents(null);
  return new TextDecoder().decode(contents);
}

const root = GLib.build_filenamev([
  GLib.get_home_dir(),
  `market-quotes-checkpoint-${GLib.uuid_string_random()}`,
]);
GLib.mkdir_with_parents(root, PRIVATE_DIRECTORY_MODE);
GLib.setenv("XDG_CACHE_HOME", root, true);
const directoryPath = `${root}/market-quotes`;
const filePath = `${directoryPath}/quote-state-v1.json`;

try {
  const { CheckpointCancelledError, readCheckpoint, writeCheckpoint } =
    await import("../../src/quote-checkpoint.js");
  const now = Date.now();
  const checkpoint = sampleCheckpoint(now);

  let readStatus = "";
  assert(
    (await readCheckpoint(new Gio.Cancellable(), {
      onStatus: (status) => {
        readStatus = status;
      },
    })) === undefined,
    "missing first-run checkpoint unexpectedly restored",
  );
  assert(readStatus === "missing", `missing checkpoint reported ${readStatus}`);

  await writeCheckpoint(checkpoint);
  const restored = await readCheckpoint();
  if (
    restored === undefined ||
    restored.entries[0]?.key !== checkpoint.entries[0]?.key ||
    restored.entries[0]?.quotes[0]?.prices[0]?.value !== 42.5
  ) {
    throw new Error("checkpoint roundtrip mismatch");
  }

  const directory = Gio.File.new_for_path(directoryPath);
  setMode(directoryPath, PUBLIC_DIRECTORY_MODE);
  assert((await readCheckpoint()) === undefined, "public checkpoint directory accepted");
  setMode(directoryPath, PRIVATE_DIRECTORY_MODE);

  directory.get_child("quote-state-v1.json").delete(null);
  Gio.File.new_for_path(filePath).make_symbolic_link("/etc/passwd", null);
  assert((await readCheckpoint()) === undefined, "checkpoint symlink accepted");

  const cancelled = new Gio.Cancellable();
  cancelled.cancel();
  let cancellationError: unknown;
  try {
    await writeCheckpoint(sampleCheckpoint(now, 1), cancelled);
  } catch (error: unknown) {
    cancellationError = error;
  }
  assert(cancellationError instanceof CheckpointCancelledError, "cancelled write was not distinct");
  assert((await readCheckpoint()) === undefined, "cancelled write created checkpoint");

  // Refuse before accepting bytes: oversized, corrupt, wrong mode, non-regular leaves.
  removeIfPresent(filePath);
  writeRaw(filePath, new Uint8Array(MAX_CHECKPOINT_BYTES + 1));
  assert((await readCheckpoint()) === undefined, "oversized checkpoint accepted");

  removeIfPresent(filePath);
  writeRaw(filePath, new TextEncoder().encode("{not json"));
  assert((await readCheckpoint()) === undefined, "corrupt checkpoint accepted");
  readStatus = "";
  await readCheckpoint(new Gio.Cancellable(), {
    onStatus: (status) => {
      readStatus = status;
    },
  });
  assert(readStatus === "malformed-or-unsafe", `corrupt checkpoint reported ${readStatus}`);

  removeIfPresent(filePath);
  writeRaw(filePath, encoded(checkpoint));
  setMode(filePath, WORLD_READABLE_FILE_MODE);
  assert((await readCheckpoint()) === undefined, "world-readable checkpoint accepted");
  setMode(filePath, GROUP_READABLE_FILE_MODE);
  assert((await readCheckpoint()) === undefined, "group-readable checkpoint accepted");
  setMode(filePath, PRIVATE_FILE_MODE);
  assert((await readCheckpoint()) !== undefined, "private checkpoint rejected after mode repair");

  removeIfPresent(filePath);
  GLib.spawn_sync(null, ["mkfifo", filePath], null, GLib.SpawnFlags.SEARCH_PATH, null);
  assert((await readCheckpoint()) === undefined, "fifo checkpoint accepted");

  removeIfPresent(filePath);
  Gio.File.new_for_path(filePath).make_directory(null);
  assert((await readCheckpoint()) === undefined, "directory checkpoint accepted");

  // Metadata captured before open must still describe the opened file.
  removeIfPresent(filePath);
  writeRaw(filePath, encoded(checkpoint));
  const replaced = await readCheckpoint(new Gio.Cancellable(), {
    afterMetadata: () => {
      writeRaw(filePath, encoded(sampleCheckpoint(now, 7)));
    },
  });
  assert(replaced === undefined, "inode replaced after metadata was accepted");

  removeIfPresent(filePath);
  writeRaw(filePath, encoded(checkpoint));
  const elsewhere = `${root}/elsewhere.json`;
  writeRaw(elsewhere, encoded(sampleCheckpoint(now, 9)));
  const linked = await readCheckpoint(new Gio.Cancellable(), {
    afterMetadata: () => {
      Gio.File.new_for_path(filePath).delete(null);
      Gio.File.new_for_path(filePath).make_symbolic_link(elsewhere, null);
    },
  });
  assert(linked === undefined, "symlink swapped after metadata was accepted");

  removeIfPresent(filePath);
  writeRaw(filePath, encoded(checkpoint));
  const grown = await readCheckpoint(new Gio.Cancellable(), {
    afterMetadata: () => {
      const stream = Gio.File.new_for_path(filePath).append_to(Gio.FileCreateFlags.NONE, null);
      stream.write_bytes(GLib.Bytes.new(new Uint8Array(MAX_CHECKPOINT_BYTES)), null);
      stream.close(null);
    },
  });
  assert(grown === undefined, "file grown after metadata was accepted");

  // Writes replace a link itself; the link target must never be written through.
  removeIfPresent(filePath);
  const outside = `${root}/outside.txt`;
  writeRaw(outside, new TextEncoder().encode("keep"));
  Gio.File.new_for_path(filePath).make_symbolic_link(outside, null);
  await writeCheckpoint(sampleCheckpoint(now, 3));
  assert(readText(outside) === "keep", "write followed symlink to its target");
  const leaf = Gio.File.new_for_path(filePath).query_info(
    "standard::type",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
  assert(leaf.get_file_type() === Gio.FileType.REGULAR, "write left a link at the leaf");
  assert((await readCheckpoint()) !== undefined, "replaced link did not restore a checkpoint");

  // A missing directory is created private, then verified before use.
  removeTree(directory);
  await writeCheckpoint(sampleCheckpoint(now, 5));
  const created = directory.query_info(
    "unix::mode",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
  assert(
    created.get_attribute_uint32("unix::mode") % MODE_BITS === PRIVATE_DIRECTORY_MODE,
    "created checkpoint directory is not private",
  );
  assert((await readCheckpoint()) !== undefined, "created directory did not persist checkpoint");

  // A clean first run may not have an XDG cache root yet. Create exactly that owned leaf.
  const missingRoot = `${root}/fresh-cache-root`;
  GLib.setenv("XDG_CACHE_HOME", missingRoot, true);
  await writeCheckpoint(sampleCheckpoint(now, 6));
  const rootInfo = Gio.File.new_for_path(missingRoot).query_info(
    "standard::type,unix::uid,unix::mode",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
  assert(rootInfo.get_file_type() === Gio.FileType.DIRECTORY, "missing cache root was not created");
  assert(
    rootInfo.get_attribute_uint32("unix::uid") === new Gio.Credentials().get_unix_user(),
    "created cache root has wrong owner",
  );
  assert(
    rootInfo.get_attribute_uint32("unix::mode") % MODE_BITS === PRIVATE_DIRECTORY_MODE,
    "created cache root is not private",
  );
  const freshRootCheckpoint = await readCheckpoint();
  assert(
    freshRootCheckpoint?.entries[0]?.quotes[0]?.prices[0]?.value === 6,
    "missing cache root did not persist checkpoint",
  );
  GLib.setenv("XDG_CACHE_HOME", root, true);

  // A group- or world-writable ancestor of the cache root makes the cache untrusted.
  setMode(root, WORLD_WRITABLE_ROOT_MODE);
  assert((await readCheckpoint()) === undefined, "untrusted cache root accepted");
  setMode(root, PRIVATE_DIRECTORY_MODE);
  assert((await readCheckpoint()) !== undefined, "trusted cache root rejected after repair");
  print("QUOTE_CHECKPOINT_SMOKE_OK");
} finally {
  removeIfPresent(root);
}
