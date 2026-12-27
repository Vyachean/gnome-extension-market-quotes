import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { CheckpointWriter } from "../../src/checkpoint-writer.js";
import type { Checkpoint } from "../../src/quote-checkpoint-model.js";
import { CheckpointCancelledError, writeCheckpoint } from "../../src/quote-checkpoint.js";

interface PendingWrite {
  readonly tag: string;
  readonly cancellable: Gio.Cancellable;
  readonly finish: () => void;
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function tagged(tag: string): Checkpoint {
  return { bootId: tag, entries: [], version: 1 };
}

function tagOf(snapshot: Checkpoint): string {
  return snapshot.bootId ?? "";
}

const realCheckpoint: Checkpoint = { bootId: null, entries: [], version: 1 };

function blockingWriter(): {
  readonly started: string[];
  readonly pending: PendingWrite[];
  readonly write: (snapshot: Checkpoint, cancel: Gio.Cancellable) => Promise<void>;
} {
  const started: string[] = [];
  const pending: PendingWrite[] = [];
  return {
    pending,
    started,
    write: (snapshot, cancel) => {
      const tag = tagOf(snapshot);
      started.push(tag);
      return new Promise<void>((resolve) => {
        pending.push({
          cancellable: cancel,
          finish: () => {
            resolve();
          },
          tag,
        });
      });
    },
  };
}

const ignoreReceipt = (): null => null;

function lazySave(writer: CheckpointWriter, snapshot: Checkpoint): void {
  writer.save(snapshot).then(ignoreReceipt, ignoreReceipt);
}

function flush(): Promise<void> {
  return new Promise<void>((resolve) => {
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

function nextPending(writes: { readonly pending: PendingWrite[] }): PendingWrite {
  const write = writes.pending.shift();
  assert(write !== undefined, "expected a started write");
  return write;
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

async function checkNewestSnapshotWins(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  lazySave(writer, tagged("s1"));
  lazySave(writer, tagged("s2"));
  lazySave(writer, tagged("s3"));
  await flush();
  assert(
    writes.started.join(",") === "s3",
    `coalescing wrote ${writes.started.join(",")} instead of only the newest snapshot`,
  );
  lazySave(writer, tagged("s4"));
  await flush();
  assert(writes.started.join(",") === "s3", "a second write started while one was in flight");
  nextPending(writes).finish();
  await flush();
  assert(
    writes.started.join(",") === "s3,s4",
    `queued snapshot was not written after the in-flight write: ${writes.started.join(",")}`,
  );
  nextPending(writes).finish();
  await flush();
  assert(writes.pending.length === 0, "write remained pending after drain");
}

async function checkSaveDuringFinishingWrite(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  lazySave(writer, tagged("a1"));
  await flush();
  nextPending(writes).finish();
  lazySave(writer, tagged("a2"));
  await flush();
  assert(writes.started.join(",") === "a1,a2", "save racing a finishing write was dropped");
  nextPending(writes).finish();
  await flush();
  lazySave(writer, tagged("a3"));
  await flush();
  assert(writes.started.join(",") === "a1,a2,a3", "writer wedged");
  nextPending(writes).finish();
  await flush();
}

async function checkRetireCancelsAndWaitsForRealFinish(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  lazySave(writer, tagged("r1"));
  await flush();
  lazySave(writer, tagged("r2"));
  const inFlight = nextPending(writes);
  const retired = writer.retire();
  assert(inFlight.cancellable.is_cancelled(), "retire did not cancel the in-flight write");
  let settled = false;
  const tracked = retired.then(() => {
    settled = true;
  });
  lazySave(writer, tagged("r3"));
  await flush();
  assert(!settled, "retire resolved before the cancelled write really finished");
  assert(writes.started.join(",") === "r1", "a write started after retirement");
  inFlight.finish();
  await tracked;
  await flush();
  assert(settled, "retire did not resolve after the write finished");
  assert(writes.started.join(",") === "r1", "queued snapshot was written after retirement");
}

async function checkNewGenerationWaitsForOldWrite(): Promise<void> {
  const oldWrites = blockingWriter();
  const oldWriter = new CheckpointWriter(oldWrites.write);
  lazySave(oldWriter, tagged("old"));
  await flush();
  let oldFinished = false;
  const oldInFlight = nextPending(oldWrites);
  const retired = oldWriter.retire().then(() => {
    oldFinished = true;
  });
  const newWrites = blockingWriter();
  const started = retired.then(async () => {
    const newWriter = new CheckpointWriter(newWrites.write);
    assert(oldFinished, "new generation started before the old write settled");
    lazySave(newWriter, tagged("new"));
    await flush();
  });
  await flush();
  assert(newWrites.started.length === 0, "new generation wrote before the old one settled");
  oldInFlight.finish();
  await started;
  assert(newWrites.started.join(",") === "new", "new generation did not write its newest snapshot");
  nextPending(newWrites).finish();
  await flush();
}

async function checkFailedWriteDoesNotWedge(): Promise<void> {
  const started: string[] = [];
  const writer = new CheckpointWriter((snapshot) => {
    const tag = tagOf(snapshot);
    started.push(tag);
    if (tag === "bad") {
      return Promise.reject(new Error("fixture write failure"));
    }
    return Promise.resolve();
  });
  lazySave(writer, tagged("bad"));
  await flush();
  lazySave(writer, tagged("good"));
  await flush();
  assert(started.join(",") === "bad,good", "a failed write wedged later saves");
}

async function checkNoWriteAfterRetireWithoutInFlight(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  await writer.retire();
  lazySave(writer, tagged("late"));
  await flush();
  assert(writes.started.length === 0, "a write started after retirement without a pending save");
}

async function checkReceiptsReportSettlement(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  const inFlight = writer.save(tagged("c1"));
  await flush();
  const queued = writer.save(tagged("c2"));
  const retired = writer.retire();
  nextPending(writes).finish();
  await retired;
  const covered = await inFlight;
  assert(covered.ok, "in-flight save did not report its write");
  const uncovered = await queued;
  assert(!uncovered.ok, "queued save reported success after retirement");
  const failing = new CheckpointWriter(() => Promise.reject(new Error("fixture write failure")));
  const failure = await failing.save(tagged("f1"));
  assert(!failure.ok, "failed write reported success");
}

async function checkStorageReceiptsAreActual(): Promise<void> {
  const writer = new CheckpointWriter(writeCheckpoint);
  const root = GLib.build_filenamev([
    GLib.get_home_dir(),
    `market-quotes-writer-${GLib.uuid_string_random()}`,
  ]);
  GLib.mkdir_with_parents(root, 0o700);
  GLib.setenv("XDG_CACHE_HOME", root, true);
  const directory = Gio.File.new_for_path(`${root}/market-quotes`);
  try {
    const invalid = await writer.save({ bootId: "x".repeat(5000), entries: [], version: 1 });
    assert(!invalid.ok, "invalid snapshot reported a durable write");
    const firstRun = await writer.save(realCheckpoint);
    assert(firstRun.ok, "first write into a missing owned cache directory failed");

    let releaseCancellation!: () => void;
    const cancellationGate = new Promise<void>((resolve) => {
      releaseCancellation = resolve;
    });
    const cancellationWriter = new CheckpointWriter(async (snapshot, token) => {
      await cancellationGate;
      await writeCheckpoint(snapshot, token);
    });
    const cancellationPending = cancellationWriter.save(realCheckpoint);
    await flush();
    const cancellationRetirement = cancellationWriter.retire();
    releaseCancellation();
    await cancellationRetirement;
    const cancellation = await cancellationPending;
    assert(!cancellation.ok, "cancelled storage write reported success");
    assert(
      cancellation.error instanceof CheckpointCancelledError,
      "cancelled storage write did not preserve a distinguishable error",
    );

    directory.set_attribute_uint32(
      "unix::mode",
      0o777,
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      null,
    );
    const unsafe = await writer.save(realCheckpoint);
    assert(!unsafe.ok, "unsafe directory reported a durable write");

    directory.set_attribute_uint32(
      "unix::mode",
      0o700,
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      null,
    );
    directory.get_child("quote-state-v1.json").delete(null);
    const leafDirectory = directory.get_child("quote-state-v1.json");
    leafDirectory.make_directory(null);
    const refused = await writer.save(realCheckpoint);
    assert(!refused.ok, "refused replacement reported a durable write");
    leafDirectory.delete(null);
  } finally {
    removeTree(Gio.File.new_for_path(root));
  }
}

await checkReceiptsReportSettlement();
await checkStorageReceiptsAreActual();
await checkNewestSnapshotWins();
await checkSaveDuringFinishingWrite();
await checkRetireCancelsAndWaitsForRealFinish();
await checkNewGenerationWaitsForOldWrite();
await checkFailedWriteDoesNotWedge();
await checkNoWriteAfterRetireWithoutInFlight();
print("CHECKPOINT_WRITER_SMOKE_OK");
