import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { createDeadline } from "../../src/request-deadline.js";
import { readJson } from "../../src/response-stream.js";
import { activeSourceCount, removeAllTimeouts, timeoutAdd } from "../../src/timeouts.js";
import { field, MAX_RESPONSE_BYTES } from "../../src/validation.js";
import { checkCooldowns } from "./network-cooldown-smoke.js";
import { checkPollingLifecycle } from "./network-poll-smoke.js";
import { checkActualScheduling } from "./poll-scheduling-smoke.js";
import { checkPollCadence } from "./poll-cadence-smoke.js";
import { checkOwnerSlowUrls } from "../shell/owner-scheduler-smoke.js";
import { checkRetryOfflineCadence } from "./poll-retry-offline-smoke.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

/** Offline unit regression only; the GTK-to-Shell-to-scheduler proof uses the exported artifact. */
const SYNTHETIC_OWNER_ROWS: [string, string] = [
  JSON.stringify({
    api: "coinbase",
    base: "BTC",
    format: "{b}/{q} {v}",
    quote: "USD",
    update_interval: 3600,
  }),
  JSON.stringify({
    api: "coinbase",
    base: "USD",
    format: "{b}/{q} {v}",
    quote: "GEL",
    update_interval: 21_600,
  }),
];

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    timeoutAdd(milliseconds, resolve);
  });
}

async function assertRejects(operation: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await operation();
  } catch {
    return;
  }
  throw new Error(message);
}

async function read(bytes: Uint8Array, cancellable: Gio.Cancellable): Promise<unknown> {
  const stream = Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(bytes));
  try {
    return await readJson(stream, cancellable);
  } finally {
    stream.close(null);
  }
}

async function checkDeadlines(): Promise<void> {
  const parent = new Gio.Cancellable();
  const first = createDeadline(parent, 10);
  const second = createDeadline(parent, 1000);
  try {
    await wait(50);
    assert(first.expired(), "Request deadline did not expire");
    assert(first.cancellable.is_cancelled(), "Expired request was not cancelled");
    assert(!parent.is_cancelled(), "Deadline cancelled the parent");
    assert(!second.cancellable.is_cancelled(), "Deadline cancelled another request");
    parent.cancel();
    assert(second.cancellable.is_cancelled(), "Parent cancellation did not propagate");
    assert(!second.expired(), "Parent cancellation was confused with timeout");
  } finally {
    first.dispose();
    second.dispose();
  }

  const alreadyCancelled = createDeadline(parent, 1000);
  try {
    assert(alreadyCancelled.cancellable.is_cancelled(), "Pre-cancelled parent ignored");
  } finally {
    alreadyCancelled.dispose();
  }

  const freshParent = new Gio.Cancellable();
  const disposed = createDeadline(freshParent, 10);
  disposed.dispose();
  disposed.dispose();
  freshParent.cancel();
  await wait(50);
  assert(!disposed.cancellable.is_cancelled(), "Disposed request still receives cancellation");
  assert(!disposed.expired(), "Disposed timer was not removed");
}

async function checkResponses(): Promise<void> {
  const encoder = new TextEncoder();
  const cancellable = new Gio.Cancellable();
  const data = await read(encoder.encode('{"price":"123.45"}'), cancellable);
  assert(field(data, "price") === "123.45", "Valid JSON was not read");

  const boundary = new Uint8Array(MAX_RESPONSE_BYTES);
  boundary.fill(32);
  boundary.set(encoder.encode('{"price":1}'));
  assert(field(await read(boundary, cancellable), "price") === 1, "Exact size limit rejected");
  const expected = `${"a".repeat(16_373)}₾`;
  const split = encoder.encode(JSON.stringify({ value: expected }));
  const decoded = await read(split, cancellable);
  assert(field(decoded, "value") === expected, "UTF-8 spanning chunks corrupted");

  const large = new Uint8Array(MAX_RESPONSE_BYTES + 1);
  large.fill(32);
  await assertRejects(() => read(large, cancellable), "Oversized response accepted");
  await assertRejects(() => read(encoder.encode("{"), cancellable), "Malformed JSON accepted");
  await assertRejects(
    () => read(new Uint8Array([34, 255, 34]), cancellable),
    "Invalid UTF-8 accepted",
  );

  cancellable.cancel();
  await assertRejects(
    () => read(encoder.encode('{"price":1}'), cancellable),
    "Cancelled stream accepted",
  );
}

try {
  await checkDeadlines();
  await checkResponses();
  await checkCooldowns();
  await checkPollingLifecycle();
  await checkActualScheduling();
  await checkPollCadence();
  await checkOwnerSlowUrls(SYNTHETIC_OWNER_ROWS);
  await checkRetryOfflineCadence();
  assert(activeSourceCount() === 0, "Extension left GLib sources running");
  console.log("GJS_NETWORK_SMOKE_OK");
} finally {
  removeAllTimeouts();
}
