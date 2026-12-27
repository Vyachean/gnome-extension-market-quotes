import Gio from "gi://Gio";
import {
  decodeCheckpoint,
  encodeCheckpoint,
  MAX_CHECKPOINT_BYTES,
  type Checkpoint,
} from "./quote-checkpoint-model.js";
import {
  closeStream,
  cacheRoot,
  GROUP_OR_OTHER_ACCESS,
  hasBits,
  isMissingDirectory,
  isNotFound,
  makePrivateDirectory,
  openRead,
  queryInfo,
  readBounded,
  readChunk,
  readFailureStatus,
  replaceContents,
  streamInfo,
  trustedCacheAncestors,
  type CheckpointReadStatus,
} from "./quote-checkpoint-io.js";
export type { Checkpoint, CheckpointEntry } from "./quote-checkpoint-model.js";

/*
 * Threat boundary: protected ancestors (owned by root or the current user, not group/other
 * writable) and the private current-uid `market-quotes` directory deny cross-user modification.
 * A process running as the same uid already can read and change the user's files, and Gio's
 * path-based async APIs cannot provide an absolute race-free O_NOFOLLOW guarantee against it.
 * Reads compare metadata before and after open; writes replace the leaf with rename semantics.
 */

const FILE_NAME = "quote-state-v1.json";
const DIRECTORY_NAME = "market-quotes";
const BOOT_ID_PATH = "/proc/sys/kernel/random/boot_id";
const UNKNOWN_BOOT_ID = "unknown";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Test seam: lets fixtures change the file between metadata capture and open. */
export interface ReadHooks {
  readonly afterMetadata?: () => void;
  readonly onStatus?: (status: CheckpointReadStatus) => void;
}

function reportReadStatus(hooks: ReadHooks, status: CheckpointReadStatus): void {
  hooks.onStatus?.(status);
}

export type { CheckpointReadStatus } from "./quote-checkpoint-io.js";

export class CheckpointCancelledError extends Error {
  public constructor() {
    super("checkpoint write cancelled");
    this.name = "CheckpointCancelledError";
  }
}

function currentUid(): number {
  return new Gio.Credentials().get_unix_user();
}

function isPrivateDirectory(info: Gio.FileInfo, owner: number): boolean {
  return (
    info.get_file_type() === Gio.FileType.DIRECTORY &&
    info.get_attribute_uint32("unix::uid") === owner &&
    !hasBits(info.get_attribute_uint32("unix::mode"), GROUP_OR_OTHER_ACCESS)
  );
}

function isRegularPrivate(info: Gio.FileInfo, owner: number): boolean {
  return (
    info.get_file_type() === Gio.FileType.REGULAR &&
    info.get_attribute_uint32("unix::uid") === owner &&
    !hasBits(info.get_attribute_uint32("unix::mode"), GROUP_OR_OTHER_ACCESS)
  );
}

/** The opened descriptor must be the same bounded private regular file captured before open. */
function isSameOpenFile(before: Gio.FileInfo, opened: Gio.FileInfo, owner: number): boolean {
  return (
    isRegularPrivate(opened, owner) &&
    opened.get_size() <= MAX_CHECKPOINT_BYTES &&
    opened.get_attribute_uint32("unix::device") === before.get_attribute_uint32("unix::device") &&
    opened.get_attribute_uint64("unix::inode") === before.get_attribute_uint64("unix::inode")
  );
}

/** Verify (or, when creating, create and then verify) the private cache directory. */
async function trustedDirectory(
  create: boolean,
  owner: number,
  cancel: Gio.Cancellable,
): Promise<Gio.File | undefined> {
  const rootPath = cacheRoot();
  if (rootPath === undefined || !(await trustedCacheAncestors(rootPath, owner, cancel, create))) {
    return undefined;
  }
  const directory = Gio.File.new_for_path(rootPath).get_child(DIRECTORY_NAME);
  try {
    let info: Gio.FileInfo;
    try {
      info = await queryInfo(directory, cancel);
    } catch (error: unknown) {
      if (!create || !isNotFound(error)) {
        return undefined;
      }
      // Creates exactly one leaf beneath the verified root; mkdir never follows a pre-existing link.
      await makePrivateDirectory(directory, cancel);
      info = await queryInfo(directory, cancel);
    }
    return isPrivateDirectory(info, owner) ? directory : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read: the leaf must be a private regular file or missing. Write: a regular file or a link is
 * replaced by rename, so the link itself is replaced and its target is never written.
 */
async function cacheFile(
  create: boolean,
  owner: number,
  cancel: Gio.Cancellable,
): Promise<Gio.File | undefined> {
  const directory = await trustedDirectory(create, owner, cancel);
  if (directory === undefined) {
    return undefined;
  }
  const file = directory.get_child(FILE_NAME);
  try {
    const info = await queryInfo(file, cancel);
    const type = info.get_file_type();
    const acceptable = create
      ? type === Gio.FileType.REGULAR || type === Gio.FileType.SYMBOLIC_LINK
      : isRegularPrivate(info, owner);
    return acceptable ? file : undefined;
  } catch (error: unknown) {
    return isNotFound(error) ? file : undefined;
  }
}

export async function readCheckpoint(
  cancel = new Gio.Cancellable(),
  hooks: ReadHooks = {},
): Promise<Checkpoint | undefined> {
  try {
    const owner = currentUid();
    const file = await cacheFile(false, owner, cancel);
    if (file === undefined) {
      const rootPath = cacheRoot();
      if (
        rootPath !== undefined &&
        (await trustedCacheAncestors(rootPath, owner, cancel, false)) &&
        (await isMissingDirectory(rootPath, cancel))
      ) {
        reportReadStatus(hooks, "missing");
        return undefined;
      }
      reportReadStatus(hooks, cancel.is_cancelled() ? "cancelled" : "malformed-or-unsafe");
      return undefined;
    }
    let before: Gio.FileInfo;
    try {
      before = await queryInfo(file, cancel);
    } catch (error: unknown) {
      reportReadStatus(hooks, readFailureStatus(error, cancel));
      return undefined;
    }
    if (!isRegularPrivate(before, owner) || before.get_size() > MAX_CHECKPOINT_BYTES) {
      reportReadStatus(hooks, "malformed-or-unsafe");
      return undefined;
    }
    hooks.afterMetadata?.();
    const stream = await openRead(file, cancel);
    let bytes: Uint8Array | null = null;
    try {
      const opened = await streamInfo(stream, cancel);
      // Re-verify the directory and leaf after open; bytes are read only if nothing changed.
      const recheck = isSameOpenFile(before, opened, owner)
        ? await cacheFile(false, owner, cancel)
        : undefined;
      if (recheck !== undefined && recheck.get_path() === file.get_path()) {
        bytes = await readBounded(stream, cancel);
      }
    } finally {
      await closeStream(stream);
    }
    if (bytes === null) {
      reportReadStatus(hooks, "malformed-or-unsafe");
      return undefined;
    }
    const decoded = decodeCheckpoint(bytes);
    if (decoded === undefined) {
      reportReadStatus(hooks, "malformed-or-unsafe");
      return undefined;
    }
    reportReadStatus(hooks, "ok");
    return decoded;
  } catch (error: unknown) {
    reportReadStatus(hooks, readFailureStatus(error, cancel));
    return undefined;
  }
}

export async function writeCheckpoint(
  checkpoint: Checkpoint,
  cancel = new Gio.Cancellable(),
): Promise<void> {
  const bytes = encodeCheckpoint(checkpoint);
  if (bytes === undefined) {
    throw new Error("checkpoint snapshot failed validation");
  }
  if (cancel.is_cancelled()) {
    throw new CheckpointCancelledError();
  }
  try {
    const file = await cacheFile(true, currentUid(), cancel);
    if (cancel.is_cancelled()) {
      throw new CheckpointCancelledError();
    }
    if (file === undefined) {
      throw new Error("checkpoint path refused by cache safety checks");
    }
    await replaceContents(file, bytes, cancel);
  } catch (error: unknown) {
    if (cancel.is_cancelled() && !(error instanceof CheckpointCancelledError)) {
      throw new CheckpointCancelledError();
    }
    throw error;
  }
}

export async function readBootId(cancel = new Gio.Cancellable()): Promise<string> {
  try {
    const stream = await openRead(Gio.File.new_for_path(BOOT_ID_PATH), cancel);
    try {
      const chunk = await readChunk(stream, cancel);
      const data = chunk.get_data();
      const value = data === null ? "" : new TextDecoder().decode(data).trim();
      return UUID_PATTERN.test(value) ? value : UNKNOWN_BOOT_ID;
    } finally {
      await closeStream(stream);
    }
  } catch {
    return UNKNOWN_BOOT_ID;
  }
}
