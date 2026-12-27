import Gio from "gi://Gio";
import type { Checkpoint } from "./quote-checkpoint-model.js";

export type WriteSnapshot = (snapshot: Checkpoint, cancel: Gio.Cancellable) => Promise<void>;

export type WriteReceipt = { readonly ok: true } | { readonly ok: false; readonly error: unknown };

interface Waiter {
  readonly sequence: number;
  readonly settle: (receipt: WriteReceipt) => void;
}

/**
 * Serialize checkpoint writes for one enable generation.
 * At most one write is in flight; saves made meanwhile coalesce so the newest snapshot is written
 * next. Each save resolves with a receipt for the write that covers it. After retire(), no write
 * starts, saves that were never covered resolve as failures, and the in-flight write is cancelled
 * and awaited for real.
 */
export class CheckpointWriter {
  private readonly write: WriteSnapshot;
  private readonly cancellable = new Gio.Cancellable();
  private desired: Checkpoint | undefined;
  private draining: Promise<void> | undefined;
  private retired = false;
  private sequence = 0;
  /** Highest save sequence handed to `write`; saves above it are not covered by any write yet. */
  private covered = 0;
  private readonly waiters: Waiter[] = [];

  public constructor(write: WriteSnapshot) {
    this.write = write;
  }

  public save(snapshot: Checkpoint): Promise<WriteReceipt> {
    if (this.retired) {
      return Promise.resolve({ error: new Error("checkpoint writer retired"), ok: false });
    }
    this.desired = snapshot;
    this.sequence += 1;
    const { sequence } = this;
    const receipt = new Promise<WriteReceipt>((resolve) => {
      this.waiters.push({ sequence, settle: resolve });
    });
    // Start the drain asynchronously so a synchronously finishing drain cannot clear this slot early.
    this.draining ??= Promise.resolve().then(() => this.drain());
    return receipt;
  }

  /** Cancel in-flight I/O and drop queued snapshots; resolves only once the write has settled. */
  public retire(): Promise<void> {
    this.retired = true;
    this.desired = undefined;
    this.cancellable.cancel();
    const uncovered: WriteReceipt = { error: new Error("checkpoint writer retired"), ok: false };
    this.settle((sequence) => sequence > this.covered, uncovered);
    return this.draining ?? Promise.resolve();
  }

  private settle(covers: (sequence: number) => boolean, receipt: WriteReceipt): void {
    for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
      const waiter = this.waiters[index];
      if (waiter !== undefined && covers(waiter.sequence)) {
        this.waiters.splice(index, 1);
        waiter.settle(receipt);
      }
    }
  }

  private async drain(): Promise<void> {
    try {
      while (!this.retired && this.desired !== undefined) {
        const next = this.desired;
        this.desired = undefined;
        const covered = this.sequence;
        this.covered = covered;
        let receipt: WriteReceipt;
        try {
          // Sequential by design: only one checkpoint write may be in flight per generation.
          // oxlint-disable-next-line eslint/no-await-in-loop -- one write at a time
          await this.write(next, this.cancellable);
          receipt = { ok: true };
        } catch (error: unknown) {
          receipt = { error, ok: false };
        }
        this.settle((sequence) => sequence <= covered, receipt);
      }
    } finally {
      this.draining = undefined;
      if (!this.retired && this.desired !== undefined) {
        this.draining = Promise.resolve().then(() => this.drain());
      }
    }
  }
}
