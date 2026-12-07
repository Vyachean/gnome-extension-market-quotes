import type Gio from "gi://Gio";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { MarketIndicator } from "./market-indicator.js";

import * as Main from "resource:///org/gnome/shell/ui/main.js";

import * as ApiService from "./api-service.js";
import * as HTTP from "./http.js";

import {
  parseIndicator,
  INDICATORS_KEY,
  FIRST_RUN_KEY,
  type IndicatorOptions,
} from "./settings.js";
import { removeAllTimeouts } from "./timeouts.js";
import { Defaults } from "./defaults.js";

class IndicatorCollection {
  private readonly settings: Gio.Settings;
  private indicators: MarketIndicator[];
  private readonly settingsChangedId: number;

  public constructor(private readonly ext: Extension) {
    this.settings = ext.getSettings();
    this.indicators = [];

    if (this.settings.get_boolean(FIRST_RUN_KEY)) {
      if (this.settings.get_strv(INDICATORS_KEY).length === 0) {
        this.initDefaults();
      }
      this.settings.set_boolean(FIRST_RUN_KEY, false);
    }

    const tryUpdateIndicators = () => {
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
    this.settings.set_strv(
      INDICATORS_KEY,
      [Defaults].map((v) => JSON.stringify(v)),
    );
  }

  private updateIndicators(): void {
    const arrOptions: IndicatorOptions[] = [];
    for (const raw of this.settings.get_strv(INDICATORS_KEY)) {
      try {
        arrOptions.push(parseIndicator(raw));
      } catch (error: unknown) {
        this.ext.getLogger().warn("Ignoring invalid indicator settings", error);
      }
    }

    if (arrOptions.length === this.indicators.length) {
      arrOptions.forEach((options, i) => {
        try {
          this.indicators[i]?.setOptions(options);
        } catch (error) {
          this.ext.getLogger().warn("Unable to update indicator", error);
        }
      });
    } else {
      this.removeAll();
      for (const [index, options] of arrOptions.entries()) {
        let view: MarketIndicator | undefined;
        try {
          view = new MarketIndicator(this.ext, options);
          Main.panel.addToStatusArea(`bitcoin-market-indicator-${index}`, view.button);
          this.indicators.push(view);
        } catch (error: unknown) {
          view?.destroy();
          this.ext.getLogger().warn("Unable to create indicator", error);
        }
      }
    }

    ApiService.setSubscribers(this.indicators, this.ext.metadata);
  }

  private removeAll(): void {
    this.indicators.forEach((i) => {
      i.destroy();
    });
    this.indicators = [];
  }

  public destroy(): void {
    this.settings.disconnect(this.settingsChangedId);
    ApiService.setSubscribers([]);
    this.removeAll();
  }
}

export default class BitcoinMarketsExtension extends Extension {
  private indicatorCollection: IndicatorCollection | null = null;

  public override enable(): void {
    if (this.indicatorCollection !== null) {
      return;
    }
    try {
      this.indicatorCollection = new IndicatorCollection(this);
    } catch (error) {
      this.getLogger().warn("Unable to enable extension", error);
    }
  }

  public override disable(): void {
    const collection = this.indicatorCollection;
    this.indicatorCollection = null;
    try {
      collection?.destroy();
    } finally {
      ApiService.destroy();
      removeAllTimeouts();
      HTTP.destroy();
    }
  }
}
