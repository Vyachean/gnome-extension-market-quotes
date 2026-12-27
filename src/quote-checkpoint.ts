import Gio from "gi://Gio";
import GLib from "gi://GLib";
import {
  decodeCheckpoint,
  encodeCheckpoint,
  MAX_CHECKPOINT_BYTES,
  type Checkpoint,
} from "./quote-checkpoint-model.js";
export type { Checkpoint, CheckpointEntry } from "./quote-checkpoint-model.js";

const FILE_NAME = "quote-state-v1.json";
const CHUNK_BYTES = 16_384;
const PRIVATE_BITS = 0o077;
const WRITE_BITS = 0o022;

function isNotFound(error: unknown): boolean {
  return (
    error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)
  );
}

function currentUid(): number {
  return new Gio.Credentials().get_unix_user();
}

function queryInfo(file: Gio.File, cancellable: Gio.Cancellable): Promise<Gio.FileInfo> {
  return new Promise((resolve, reject) => {
    file.query_info_async(
      "standard::type,standard::size,unix::uid,unix::mode",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      GLib.PRIORITY_DEFAULT,
      cancellable,
      (_source, result) => {
        try {
          resolve(file.query_info_finish(result));
        } catch (error: unknown) {
          reject(error);
        }
      },
    );
  });
}

async function safeDirectory(
  file: Gio.File,
  owner: number,
  leaf: boolean,
  cancel: Gio.Cancellable,
): Promise<boolean> {
  try {
    const info = await queryInfo(file, cancel);
    const mode = info.get_attribute_uint32("unix::mode");
    return (
      info.get_file_type() === Gio.FileType.DIRECTORY &&
      (leaf
        ? info.get_attribute_uint32("unix::uid") === owner
        : [0, owner].includes(info.get_attribute_uint32("unix::uid"))) &&
      (leaf ? (mode & PRIVATE_BITS) === 0 : (mode & WRITE_BITS) === 0)
    );
  } catch {
    return false;
  }
}

async function cacheFile(create: boolean, cancel: Gio.Cancellable): Promise<Gio.File | undefined> {
  const rootPath = GLib.getenv("XDG_CACHE_HOME") ?? GLib.get_user_cache_dir();
  if (!GLib.path_is_absolute(rootPath) || rootPath.includes("\0")) return undefined;
  const root = Gio.File.new_for_path(rootPath);
  if (root.get_path() !== rootPath.replace(/\/$/u, "")) return undefined;
  const owner = currentUid();
  let ancestor = Gio.File.new_for_path("/");
  for (const part of rootPath.split("/").filter(Boolean)) {
    ancestor = ancestor.get_child(part);
    if (!(await safeDirectory(ancestor, owner, false, cancel))) return undefined;
  }
  const directory = root.get_child("market-quotes");
  let directoryMissing = false;
  try {
    const info = await queryInfo(directory, cancel);
    const mode = info.get_attribute_uint32("unix::mode");
    if (
      info.get_file_type() !== Gio.FileType.DIRECTORY ||
      info.get_attribute_uint32("unix::uid") !== owner ||
      (mode & PRIVATE_BITS) !== 0
    )
      return undefined;
  } catch (error: unknown) {
    if (!isNotFound(error) || !create) return undefined;
    directoryMissing = true;
  }
  if (directoryMissing) {
    // Create exactly one leaf beneath the verified root; never follow a pre-existing link.
    try {
      await new Promise<void>((resolve, reject) =>
        directory.make_directory_async(GLib.PRIORITY_DEFAULT, cancel, (_source, result) => {
          try {
            directory.make_directory_finish(result);
            resolve();
          } catch (failure: unknown) {
            reject(failure);
          }
        }),
      );
      const attrs = Gio.FileInfo.new();
      attrs.set_attribute_uint32("unix::mode", 0o700);
      await new Promise<void>((resolve, reject) =>
        directory.set_attributes_async(
          attrs,
          Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
          GLib.PRIORITY_DEFAULT,
          cancel,
          (_source, result) => {
            try {
              directory.set_attributes_finish(result);
              resolve();
            } catch (failure: unknown) {
              reject(failure);
            }
          },
        ),
      );
    } catch {
      return undefined;
    }
    if (!(await safeDirectory(directory, owner, true, cancel))) return undefined;
  }
  const file = directory.get_child(FILE_NAME);
  try {
    const info = await queryInfo(file, cancel);
    const mode = info.get_attribute_uint32("unix::mode");
    if (
      info.get_file_type() !== Gio.FileType.REGULAR ||
      info.get_attribute_uint32("unix::uid") !== owner ||
      (mode & PRIVATE_BITS) !== 0
    )
      return undefined;
  } catch (error: unknown) {
    if (!isNotFound(error)) return undefined;
  }
  return file;
}

function openRead(file: Gio.File, cancel: Gio.Cancellable): Promise<Gio.FileInputStream> {
  return new Promise((resolve, reject) =>
    file.read_async(GLib.PRIORITY_DEFAULT, cancel, (_source, result) => {
      try {
        resolve(file.read_finish(result));
      } catch (error: unknown) {
        reject(error);
      }
    }),
  );
}

function readChunk(stream: Gio.FileInputStream, cancel: Gio.Cancellable): Promise<GLib.Bytes> {
  return new Promise((resolve, reject) =>
    stream.read_bytes_async(CHUNK_BYTES, GLib.PRIORITY_DEFAULT, cancel, (_source, result) => {
      try {
        resolve(stream.read_bytes_finish(result));
      } catch (error: unknown) {
        reject(error);
      }
    }),
  );
}

function closeStream(stream: Gio.FileInputStream): Promise<void> {
  return new Promise((resolve) =>
    stream.close_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
      try {
        stream.close_finish(result);
      } catch {
        /* Best effort after read failure. */
      }
      resolve();
    }),
  );
}

export async function readCheckpoint(
  cancel = new Gio.Cancellable(),
): Promise<Checkpoint | undefined> {
  try {
    const file = await cacheFile(false, cancel);
    if (file === undefined) return undefined;
    const info = await queryInfo(file, cancel);
    if (info.get_size() > MAX_CHECKPOINT_BYTES) return undefined;
    const stream = await openRead(file, cancel);
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const data = (await readChunk(stream, cancel)).get_data();
        if (data === null || data.length === 0) break;
        length += data.length;
        if (length > MAX_CHECKPOINT_BYTES) return undefined;
        chunks.push(data);
      }
    } finally {
      await closeStream(stream);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return decodeCheckpoint(bytes);
  } catch {
    return undefined;
  }
}

export async function writeCheckpoint(
  checkpoint: Checkpoint,
  cancel = new Gio.Cancellable(),
): Promise<void> {
  const bytes = encodeCheckpoint(checkpoint);
  if (bytes === undefined || cancel.is_cancelled()) return;
  const file = await cacheFile(true, cancel);
  if (file === undefined || cancel.is_cancelled()) return;
  await new Promise<void>((resolve) =>
    file.replace_contents_async(
      bytes,
      null,
      false,
      Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
      cancel,
      (_source, result) => {
        try {
          file.replace_contents_finish(result);
        } catch {
          /* Cache failure is a cold miss. */
        }
        resolve();
      },
    ),
  );
}

export async function readBootId(): Promise<string> {
  try {
    const cancel = new Gio.Cancellable();
    const file = Gio.File.new_for_path("/proc/sys/kernel/random/boot_id");
    const stream = await openRead(file, cancel);
    try {
      const data = (await readChunk(stream, cancel)).get_data();
      const value = data === null ? "" : new TextDecoder().decode(data).trim();
      return /^[0-9a-f-]{36}$/u.test(value) ? value : "unknown";
    } finally {
      await closeStream(stream);
    }
  } catch {
    return "unknown";
  }
}
