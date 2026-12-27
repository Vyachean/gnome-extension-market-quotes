import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { MAX_CHECKPOINT_BYTES } from "./quote-checkpoint-model.js";

/** Gio primitives for checkpoint files: async only, bounded reads, no synchronous calls. */

export const ATTRIBUTES =
  "standard::type,standard::size,unix::uid,unix::mode,unix::device,unix::inode";
export const GROUP_OR_OTHER_ACCESS = 0o077;
export const GROUP_OR_OTHER_WRITE = 0o022;
const CHUNK_BYTES = 16_384;
const PRIVATE_DIRECTORY_MODE = 0o700;

export function cacheRoot(): string | undefined {
  const rootPath = GLib.getenv("XDG_CACHE_HOME") ?? GLib.get_user_cache_dir();
  if (!GLib.path_is_absolute(rootPath) || rootPath.includes("\0")) {
    return undefined;
  }
  const normalized = rootPath.replace(/\/+$/u, "");
  return normalized.length > 0 && Gio.File.new_for_path(normalized).get_path() === normalized
    ? normalized
    : undefined;
}

export type CheckpointReadStatus =
  | "ok"
  | "missing"
  | "malformed-or-unsafe"
  | "read-io-failure"
  | "cancelled";
function combineFlags(
  first: Gio.FileCreateFlags,
  second: Gio.FileCreateFlags,
): Gio.FileCreateFlags {
  // oxlint-disable-next-line eslint/no-bitwise -- Gio flags are a bit mask
  return first | second;
}

const WRITE_FLAGS = combineFlags(
  Gio.FileCreateFlags.PRIVATE,
  Gio.FileCreateFlags.REPLACE_DESTINATION,
);

type AsyncCallback = (source: unknown, result: Gio.AsyncResult) => void;

/** Keep the original Gio error reachable as `cause` so callers can classify it. */
export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error), { cause: error });
}

export function isNotFound(error: unknown): boolean {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return (
    cause instanceof GLib.Error && cause.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)
  );
}

export function readFailureStatus(error: unknown, cancel: Gio.Cancellable): CheckpointReadStatus {
  if (cancel.is_cancelled()) {
    return "cancelled";
  }
  return isNotFound(error) ? "missing" : "read-io-failure";
}

export function hasBits(value: number, bits: number): boolean {
  // oxlint-disable-next-line eslint/no-bitwise -- POSIX mode bits are a bit field
  return (value & bits) !== 0;
}

export function asyncCall<T>(
  start: (callback: AsyncCallback) => void,
  finish: (result: Gio.AsyncResult) => T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    start((_source, result) => {
      try {
        resolve(finish(result));
      } catch (error: unknown) {
        reject(toError(error));
      }
    });
  });
}

export function queryInfo(file: Gio.File, cancel: Gio.Cancellable): Promise<Gio.FileInfo> {
  return asyncCall(
    (callback) => {
      file.query_info_async(
        ATTRIBUTES,
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
        GLib.PRIORITY_DEFAULT,
        cancel,
        callback,
      );
    },
    (result) => file.query_info_finish(result),
  );
}

export async function isMissingDirectory(
  rootPath: string,
  cancel: Gio.Cancellable,
): Promise<boolean> {
  try {
    await queryInfo(Gio.File.new_for_path(rootPath).get_child("market-quotes"), cancel);
    return false;
  } catch (error: unknown) {
    return isNotFound(error);
  }
}

/** Metadata of the already-open descriptor, compared against the pre-open NOFOLLOW query. */
export function streamInfo(
  stream: Gio.FileInputStream,
  cancel: Gio.Cancellable,
): Promise<Gio.FileInfo> {
  return asyncCall(
    (callback) => {
      stream.query_info_async(ATTRIBUTES, GLib.PRIORITY_DEFAULT, cancel, callback);
    },
    (result) => stream.query_info_finish(result),
  );
}

export function openRead(file: Gio.File, cancel: Gio.Cancellable): Promise<Gio.FileInputStream> {
  return asyncCall(
    (callback) => {
      file.read_async(GLib.PRIORITY_DEFAULT, cancel, callback);
    },
    (result) => file.read_finish(result),
  );
}

export function readChunk(
  stream: Gio.FileInputStream,
  cancel: Gio.Cancellable,
): Promise<GLib.Bytes> {
  return asyncCall(
    (callback) => {
      stream.read_bytes_async(CHUNK_BYTES, GLib.PRIORITY_DEFAULT, cancel, callback);
    },
    (result) => stream.read_bytes_finish(result),
  );
}

export async function closeStream(stream: Gio.FileInputStream): Promise<void> {
  try {
    await asyncCall(
      (callback) => {
        stream.close_async(GLib.PRIORITY_DEFAULT, null, callback);
      },
      (result) => stream.close_finish(result),
    );
  } catch {
    /* Best effort: the read has already been accepted or refused. */
  }
}

function concat(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** One outstanding read at a time; growth after metadata is still bounded by the byte limit. */
/** Resolves null when the stream exceeds the byte limit. */
export function readBounded(
  stream: Gio.FileInputStream,
  cancel: Gio.Cancellable,
): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const next = (): Promise<Uint8Array | null> =>
    readChunk(stream, cancel).then((chunk) => {
      const data = chunk.get_data();
      if (data === null || data.length === 0) {
        return concat(chunks, length);
      }
      length += data.length;
      if (length > MAX_CHECKPOINT_BYTES) {
        return null;
      }
      chunks.push(data);
      return next();
    });
  return next();
}

export function makePrivateDirectory(directory: Gio.File, cancel: Gio.Cancellable): Promise<void> {
  return asyncCall(
    (callback) => {
      directory.make_directory_async(GLib.PRIORITY_DEFAULT, cancel, callback);
    },
    (result) => directory.make_directory_finish(result),
  ).then(async () => {
    const attributes = Gio.FileInfo.new();
    attributes.set_attribute_uint32("unix::mode", PRIVATE_DIRECTORY_MODE);
    await asyncCall(
      (callback) => {
        directory.set_attributes_async(
          attributes,
          Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
          GLib.PRIORITY_DEFAULT,
          cancel,
          callback,
        );
      },
      (result) => directory.set_attributes_finish(result),
    );
  });
}

export async function trustedCacheAncestors(
  rootPath: string,
  owner: number,
  cancel: Gio.Cancellable,
  createRoot: boolean,
): Promise<boolean> {
  const trusted = async (path: string): Promise<boolean> => {
    try {
      const info = await queryInfo(Gio.File.new_for_path(path), cancel);
      return (
        info.get_file_type() === Gio.FileType.DIRECTORY &&
        [0, owner].includes(info.get_attribute_uint32("unix::uid")) &&
        !hasBits(info.get_attribute_uint32("unix::mode"), GROUP_OR_OTHER_WRITE)
      );
    } catch {
      return false;
    }
  };
  const check = async (path: string): Promise<boolean> => {
    const checks: Promise<boolean>[] = [];
    let ancestor = Gio.File.new_for_path("/");
    for (const part of path.split("/").filter(Boolean)) {
      ancestor = ancestor.get_child(part);
      checks.push(trusted(ancestor.get_path() ?? ""));
    }
    const results = await Promise.all(checks);
    return results.every(Boolean);
  };
  if (await check(rootPath)) {
    return true;
  }
  if (!createRoot) {
    return false;
  }
  const parent = GLib.path_get_dirname(rootPath);
  const leaf = GLib.path_get_basename(rootPath);
  if (leaf === "." || leaf === "/" || parent === rootPath || !(await check(parent))) {
    return false;
  }
  try {
    await makePrivateDirectory(Gio.File.new_for_path(rootPath), cancel);
  } catch (error: unknown) {
    if (!isNotFound(error)) {
      return false;
    }
  }
  return check(rootPath);
}

/** Atomic replacement: a link at the destination is replaced, never written through. */
export async function replaceContents(
  file: Gio.File,
  bytes: Uint8Array,
  cancel: Gio.Cancellable,
): Promise<void> {
  await asyncCall(
    (callback) => {
      file.replace_contents_async(bytes, null, false, WRITE_FLAGS, cancel, callback);
    },
    (result) => file.replace_contents_finish(result),
  );
}
