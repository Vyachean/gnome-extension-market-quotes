import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { decodeCheckpoint, encodeCheckpoint, type Checkpoint } from "./quote-checkpoint-model.js";
export type { Checkpoint, CheckpointEntry } from "./quote-checkpoint-model.js";

const FILE_NAME = "quote-state-v1.json";

function fileFor(create: boolean): Gio.File | undefined {
  const root = GLib.getenv("XDG_CACHE_HOME") ?? GLib.get_user_cache_dir();
  if (!GLib.path_is_absolute(root)) {
    return undefined;
  }
  const dir = Gio.File.new_for_path(GLib.build_filenamev([root, "market-quotes"]));
  const path = dir.get_path();
  if (path === null || !path.startsWith(`${root}/`)) {
    return undefined;
  }
  try {
    const info = dir.query_info(
      "standard::type,unix::uid,unix::mode",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      null,
    );
    if (
      info.get_file_type() !== Gio.FileType.DIRECTORY ||
      info.get_attribute_uint32("unix::uid") !== new Gio.Credentials().get_unix_user() ||
      (info.get_attribute_uint32("unix::mode") & 0o077) !== 0
    ) {
      return undefined;
    }
  } catch {
    if (!create) {
      return undefined;
    }
    const parent = dir.get_parent();
    if (parent === null || !parent.query_exists(null)) {
      return undefined;
    }
    try {
      dir.make_directory_with_parents(null);
    } catch {
      return undefined;
    }
    try {
      dir.set_attribute_uint32("unix::mode", 0o700, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    } catch {
      return undefined;
    }
  }
  return dir.get_child(FILE_NAME);
}

export async function readCheckpoint(): Promise<Checkpoint | undefined> {
  try {
    const file = fileFor(false);
    if (file === undefined) {
      return undefined;
    }
    const info = file.query_info(
      "standard::type,standard::size,unix::uid,unix::mode",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      null,
    );
    if (
      info.get_file_type() !== Gio.FileType.REGULAR ||
      info.get_attribute_uint32("unix::uid") !== new Gio.Credentials().get_unix_user() ||
      (info.get_attribute_uint32("unix::mode") & 0o077) !== 0 ||
      info.get_size() > 128 * 1024
    ) {
      return undefined;
    }
    const [bytes] = await file.load_bytes_async(null);
    return decodeCheckpoint(bytes.toArray());
  } catch {
    return undefined;
  }
}

export async function writeCheckpoint(checkpoint: Checkpoint): Promise<void> {
  const bytes = encodeCheckpoint(checkpoint);
  if (bytes === undefined) {
    return;
  }
  const file = fileFor(true);
  if (file === undefined) {
    return;
  }
  await new Promise<void>((resolve) => {
    file.replace_contents_async(
      bytes,
      null,
      false,
      Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
      null,
      (_file, result) => {
        try {
          file.replace_contents_finish(result);
        } catch {
          /* Cache failure does not affect live service */
        }
        resolve();
      },
    );
  });
}

export async function readBootId(): Promise<string> {
  try {
    const [bytes] = await Gio.File.new_for_path("/proc/sys/kernel/random/boot_id").load_bytes_async(
      null,
    );
    const value = new TextDecoder().decode(bytes.toArray()).trim();
    return /^[0-9a-f-]{36}$/.test(value) ? value : "unknown";
  } catch {
    return "unknown";
  }
}
