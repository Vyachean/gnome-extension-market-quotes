import type Gio from "gi://Gio";
import type { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { MarketIndicator } from "./market-indicator.js";

import * as Main from "resource:///org/gnome/shell/ui/main.js";

import * as ApiService from "./api-service.js";

import {
  parseIndicator,
  INDICATORS_KEY,
  FIRST_RUN_KEY,
  MAX_ACTIVE_INDICATORS,
  MAX_CONFIGURATION_DIAGNOSTICS,
  MAX_CONFIGURATION_LENGTH,
  type IndicatorOptions,
} from "./settings.js";
import { MAX_SETTINGS_LENGTH } from "./validation.js";
import { NewIndicatorDefaults } from "./defaults.js";

export class IndicatorCollection {
  private readonly settings: Gio.Settings;
  private indicators: (MarketIndicator | undefined)[];
  private readonly settingsChangedId: number;

  private readonly ext: Extension;

  public constructor(ext: Extension) {
    this.ext = ext;
    this.settings = ext.getSettings();
    this.indicators = [];

    if (this.settings.get_boolean(FIRST_RUN_KEY)) {
      if (this.settings.get_user_value(INDICATORS_KEY) === null) {
        this.initDefaults();
      }
      if (!this.settings.set_boolean(FIRST_RUN_KEY, false)) {
        this.ext.getLogger().warn("Unable to record first-run completion");
      }
    }

    const tryUpdateIndicators = (): void => {
      try {
        this.updateIndicators();
      } catch (error) {
        this.ext.getLogger().warn("Unable to update indicator", error);
      }
    };

    this.settingsChangedId = this.settings.connect("changed::indicators", tryUpdateIndicators);

    tryUpdateIndicators();
  }

  private initDefaults(): void {
    if (!this.settings.set_strv(INDICATORS_KEY, [JSON.stringify(NewIndicatorDefaults)])) {
      throw new Error("Unable to initialize default indicator");
    }
  }

  private updateIndicators(): void {
    const arrOptions: IndicatorOptions[] = [];
    const rawOptions = this.settings.get_strv(INDICATORS_KEY);
    let work = 0;
    let diagnostics = 0;
    let skipped = 0;
    const diagnose = (message: string, error?: unknown): void => {
      if (diagnostics < MAX_CONFIGURATION_DIAGNOSTICS) {
        this.ext.getLogger().warn(message, error);
        diagnostics += 1;
      }
    };
    if (rawOptions.length > MAX_ACTIVE_INDICATORS) {
      diagnose("Too many saved indicators; remaining entries are inactive");
    }
    for (const raw of rawOptions.slice(0, MAX_ACTIVE_INDICATORS)) {
      // Reject oversized rows without charging them to the aggregate budget, so
      // Malformed entries cannot deactivate later valid entries.
      if (raw.length > MAX_SETTINGS_LENGTH) {
        skipped += 1;
        continue;
      }
      if (work + raw.length > MAX_CONFIGURATION_LENGTH) {
        skipped += 1;
        continue;
      }
      work += raw.length;
      try {
        arrOptions.push(parseIndicator(raw));
      } catch (error: unknown) {
        diagnose("Ignoring invalid indicator settings", error);
      }
    }
    if (skipped > 0) {
      diagnose("Configuration work limit reached; some indicators are inactive");
    }

    // Reuse panel actors and retain subscriptions until the final target set is known.
    // Resizing must not discard unaffected quotes or cancel their requests.
    for (const indicator of this.indicators.splice(arrOptions.length)) {
      indicator?.destroy();
    }
    for (const [index, options] of arrOptions.entries()) {
      const existing = this.indicators[index];
      if (existing !== undefined) {
        try {
          existing.setOptions(options);
        } catch (error: unknown) {
          this.ext.getLogger().warn("Unable to update indicator", error);
        }
        continue;
      }
      let view: MarketIndicator | undefined;
      try {
        view = new MarketIndicator(this.ext, options);
        Main.panel.addToStatusArea(`market-quotes-indicator-${index}`, view.button);
        this.indicators[index] = view;
      } catch (error: unknown) {
        view?.destroy();
        this.ext.getLogger().warn("Unable to create indicator", error);
      }
    }

    ApiService.setSubscribers(
      this.indicators.filter((indicator) => indicator !== undefined),
      this.ext.metadata,
    );
  }

  private removeAll(): void {
    for (const indicator of this.indicators) {
      indicator?.destroy();
    }
    this.indicators = [];
  }

  /**
   * Extension disable only releases the panel actors. Subscriber and cadence state is
   * suspended by ApiService.destroy afterwards; clearing targets here would be treated
   * as a genuine settings removal and would erase the last quote and due times.
   */
  public destroy(): void {
    this.settings.disconnect(this.settingsChangedId);
    this.removeAll();
  }
}
