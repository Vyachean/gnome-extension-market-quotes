import type Gio from "gi://Gio";
import { FIRST_RUN_KEY, INDICATORS_KEY, configurationWithinLimit } from "../settings.js";
import type { Translate } from "./indicator-editor.js";

/** Returns a user-facing refusal when the configuration cannot be stored, otherwise undefined. */
export function storageRefusal(
  settings: Gio.Settings,
  raws: readonly string[],
  translate: Translate,
): string | undefined {
  let withinLimit = false;
  try {
    withinLimit = configurationWithinLimit(raws);
  } catch {
    withinLimit = false;
  }
  if (!withinLimit) {
    return translate(
      "Configuration exceeds the saved size limit. Remove an indicator or inactive entries.",
    );
  }
  if (
    !settings.is_writable(INDICATORS_KEY) ||
    (settings.get_boolean(FIRST_RUN_KEY) && !settings.is_writable(FIRST_RUN_KEY))
  ) {
    return translate("Settings are not writable.");
  }
  return undefined;
}

/** Writes the single aggregate strv and clears first-run only after the configuration is stored. */
export function storeIndicators(settings: Gio.Settings, raws: readonly string[]): boolean {
  if (!settings.set_strv(INDICATORS_KEY, [...raws])) {
    return false;
  }
  if (settings.get_boolean(FIRST_RUN_KEY)) {
    settings.set_boolean(FIRST_RUN_KEY, false);
  }
  return true;
}
