import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import { CheckpointWriter } from "../../src/checkpoint-writer.js";
import type { Checkpoint } from "../../src/quote-checkpoint-model.js";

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

/** Writes block until the test releases them; every started write is recorded in order. */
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

/** Let every queued microtask and idle callback run before observing state. */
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

async function checkNewestSnapshotWins(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  writer.save(tagged("s1"));
  writer.save(tagged("s2"));
  writer.save(tagged("s3"));
  await flush();
  // Saves before the drain starts coalesce: only the newest snapshot is written.
  assert(
    writes.started.join(",") === "s3",
    `coalescing wrote ${writes.started.join(",")} instead of only the newest snapshot`,
  );
  writer.save(tagged("s4"));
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
  assert(writes.pending.length === 0, "a write remained pending after the queue drained");
}

async function checkSaveDuringFinishingWrite(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  writer.save(tagged("a1"));
  await flush();
  // A save that lands as the in-flight write completes must not be dropped.
  nextPending(writes).finish();
  writer.save(tagged("a2"));
  await flush();
  assert(writes.started.join(",") === "a1,a2", "save racing a finishing write was dropped");
  nextPending(writes).finish();
  await flush();
  writer.save(tagged("a3"));
  await flush();
  assert(writes.started.join(",") === "a1,a2,a3", "writer wedged after draining");
  nextPending(writes).finish();
  await flush();
}

async function checkRetireCancelsAndWaitsForRealFinish(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  writer.save(tagged("r1"));
  await flush();
  writer.save(tagged("r2"));
  const inFlight = nextPending(writes);
  const retired = writer.retire();
  assert(inFlight.cancellable.is_cancelled(), "retire did not cancel the in-flight write");
  let settled = false;
  const tracked = retired.then(() => {
    settled = true;
  });
  writer.save(tagged("r3"));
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
  oldWriter.save(tagged("old"));
  await flush();
  let oldFinished = false;
  const oldInFlight = nextPending(oldWrites);
  const retired = oldWriter.retire().then(() => {
    oldFinished = true;
  });
  // The new generation may only start writing once the retired write has really settled.
  const newWrites = blockingWriter();
  const started = retired.then(async () => {
    const newWriter = new CheckpointWriter(newWrites.write);
    assert(oldFinished, "new generation started before the old write settled");
    newWriter.save(tagged("new"));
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
  writer.save(tagged("bad"));
  await flush();
  writer.save(tagged("good"));
  await flush();
  assert(started.join(",") === "bad,good", "a failed write wedged later saves");
}

async function checkNoWriteAfterRetireWithoutInFlight(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  await writer.retire();
  writer.save(tagged("late"));
  await flush();
  assert(writes.started.length === 0, "a write started after retirement without a pending save");
}

await checkNewestSnapshotWins();
await checkSaveDuringFinishingWrite();
await checkRetireCancelsAndWaitsForRealFinish();
await checkNewGenerationWaitsForOldWrite();
await checkFailedWriteDoesNotWedge();
await checkNoWriteAfterRetireWithoutInFlight();
print("CHECKPOINT_WRITER_SMOKE_OK");
