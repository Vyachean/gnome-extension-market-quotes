import Gio from "gi://Gio";
import { assert } from "./assert.js";

/** Runs one genuine X11 input or window command through xdotool and resolves with its stdout. */
export function xdotool(...args: string[]): Promise<string> {
  const process = Gio.Subprocess.new(
    ["timeout", "5s", "xdotool", ...args],
    Gio.SubprocessFlags.STDOUT_PIPE,
  );
  return new Promise<string>((resolve, reject) => {
    process.communicate_utf8_async(null, null, (completed, result) => {
      try {
        assert(completed !== null, "xdotool process disappeared");
        const [ok, stdout, stderr] = completed.communicate_utf8_finish(result);
        if (!ok || !completed.get_successful()) {
          reject(new Error(`xdotool failed: ${stderr}`));
          return;
        }
        resolve(stdout);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}
