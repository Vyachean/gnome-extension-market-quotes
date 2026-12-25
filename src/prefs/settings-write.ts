import { FIRST_RUN_KEY, INDICATORS_KEY, configurationWithinLimit } from "../settings.js";

/** Localizes a user-facing message; kept structural so this module stays free of GTK imports. */
type Translate = (message: string) => string;

/** The GSettings operations used for a write; `Gio.Settings` satisfies it structurally. */
export interface IndicatorStore {
  get_boolean: (key: string) => boolean;
  set_boolean: (key: string, value: boolean) => boolean;
  set_strv: (key: string, value: string[]) => boolean;
}

/** The GSettings access needed to decide whether a configuration can be stored. */
export interface IndicatorWriteAccess extends IndicatorStore {
  is_writable: (key: string) => boolean;
}

/** Returns a user-facing refusal when the configuration cannot be stored, otherwise undefined. */
export function storageRefusal(
  settings: IndicatorWriteAccess,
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
