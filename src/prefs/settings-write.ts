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

/**
 * `refused` means nothing was stored. `partial` means the aggregate was stored but the first-run
 * marker could not be cleared; the stored configuration is then authoritative and must not roll back.
 */
export type StoreOutcome = "stored" | "partial" | "refused";

/** The GSettings operations used for a write; `Gio.Settings` satisfies it structurally. */
export interface IndicatorStore {
  get_boolean: (key: string) => boolean;
  set_boolean: (key: string, value: boolean) => boolean;
  set_strv: (key: string, value: string[]) => boolean;
}

/** Writes the single aggregate strv and clears first-run only after the configuration is stored. */
export function storeIndicators(settings: IndicatorStore, raws: readonly string[]): StoreOutcome {
  if (!settings.set_strv(INDICATORS_KEY, [...raws])) {
    return "refused";
  }
  if (settings.get_boolean(FIRST_RUN_KEY) && !settings.set_boolean(FIRST_RUN_KEY, false)) {
    return "partial";
  }
  return "stored";
}
