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

/** Saves whose receipts a scenario does not inspect; a settled receipt must never reject. */
function ignoreReceipt(): null {
  return null;
}

function lazySave(writer: CheckpointWriter, snapshot: Checkpoint): void {
  writer.save(snapshot).then(ignoreReceipt, ignoreReceipt);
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
  lazySave(writer, tagged("s1"));
  lazySave(writer, tagged("s2"));
  lazySave(writer, tagged("s3"));
  await flush();
  // Saves before the drain starts coalesce: only the newest snapshot is written.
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
  assert(writes.pending.length === 0, "a write remained pending after the queue drained");
}

async function checkSaveDuringFinishingWrite(): Promise<void> {
  const writes = blockingWriter();
  const writer = new CheckpointWriter(writes.write);
  lazySave(writer, tagged("a1"));
  await flush();
  // A save that lands as the in-flight write completes must not be dropped.
  nextPending(writes).finish();
  lazySave(writer, tagged("a2"));
  await flush();
  assert(writes.started.join(",") === "a1,a2", "save racing a finishing write was dropped");
  nextPending(writes).finish();
  await flush();
  lazySave(writer, tagged("a3"));
  await flush();
  assert(writes.started.join(",") === "a1,a2,a3", "writer wedged after draining");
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
  // The new generation may only start writing once the retired write has really settled.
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

await checkReceiptsReportSettlement();
await checkNewestSnapshotWins();
await checkSaveDuringFinishingWrite();
await checkRetireCancelsAndWaitsForRealFinish();
await checkNewGenerationWaitsForOldWrite();
await checkFailedWriteDoesNotWedge();
await checkNoWriteAfterRetireWithoutInFlight();
print("CHECKPOINT_WRITER_SMOKE_OK");
