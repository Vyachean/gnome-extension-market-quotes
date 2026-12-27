import Gio from "gi://Gio";
import type { Checkpoint } from "./quote-checkpoint-model.js";

export type WriteSnapshot = (snapshot: Checkpoint, cancel: Gio.Cancellable) => Promise<void>;

/**
 * Serialize checkpoint writes for one enable generation.
 * At most one write is in flight; saves made meanwhile coalesce so the newest snapshot is written
 * next. After retire(), no write starts, and the retired write is cancelled and awaited for real.
 */
export class CheckpointWriter {
  private readonly write: WriteSnapshot;
  private readonly cancellable = new Gio.Cancellable();
  private desired: Checkpoint | undefined;
  private draining: Promise<void> | undefined;
  private retired = false;

  public constructor(write: WriteSnapshot) {
    this.write = write;
  }

  public save(snapshot: Checkpoint): void {
    if (this.retired) {
      return;
    }
    this.desired = snapshot;
    // Start the drain asynchronously so a synchronously finishing drain cannot clear this slot early.
    this.draining ??= Promise.resolve().then(() => this.drain());
  }

  /** Cancel in-flight I/O and drop queued snapshots; resolves only once the write has settled. */
  public retire(): Promise<void> {
    this.retired = true;
    this.desired = undefined;
    this.cancellable.cancel();
    return this.draining ?? Promise.resolve();
  }

  private async drain(): Promise<void> {
    try {
      while (!this.retired && this.desired !== undefined) {
        const next = this.desired;
        this.desired = undefined;
        // Sequential by design: only one checkpoint write may be in flight per generation.
        // oxlint-disable-next-line eslint/no-await-in-loop -- one write at a time
        await this.write(next, this.cancellable);
      }
    } catch {
      /* Cache failure is a cold miss; the next save retries with newer data. */
    } finally {
      this.draining = undefined;
    }
  }
}
