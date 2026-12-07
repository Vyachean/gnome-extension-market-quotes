import type Gio from "gi://Gio";
import St from "gi://St";
import Clutter from "gi://Clutter";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { registerGObjectClass } from "./gjs.js";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import * as ApiService from "./api-service.js";
import * as Format from "./format/format.js";
import * as HTTP from "./http.js";

import {
  parseIndicator,
  INDICATORS_KEY,
  FIRST_RUN_KEY,
  type IndicatorOptions,
} from "./settings.js";
import { getProvider } from "./providers/index.js";
import { removeAllTimeouts } from "./timeouts.js";
import { Defaults } from "./defaults.js";

const symbols = {
  down: "\u25bc",
  error: "\u26A0",
  refresh: "\u27f3",
  unchanged: " ",
  up: "\u25b2",
};

interface ClutterTextLike {
  set_line_wrap(wrap: boolean): void;
  set_text(text: string): void;
}

interface StLabelWithClutterText {
  set_style(style: string): void;
  clutter_text: ClutterTextLike;
}

type PopupMenuItemWithLabel = PopupMenu.PopupMenuItem & {
  label: StLabelWithClutterText;
};

interface ActorContainer {
  add_child(child: Clutter.Actor): void;
}

class MarketIndicatorView extends PanelMenu.Button {
  public options: IndicatorOptions | undefined;
  public providerLabel!: string;
  private lastUpdate: Date | undefined;
  public indicatorView!: St.Label;
  public statusView!: St.Label;
  public popupItemStatus!: PopupMenuItemWithLabel;
  public popupItemSettings!: PopupMenu.PopupMenuItem;

  // Actor!: Clutter.Actor;

  public constructor(
    private readonly ext: Extension,
    options: IndicatorOptions,
  ) {
    super(1, "Bitcoin Markets Indicator", false);
    this.providerLabel = "[providerlabel]";
    this.initLayout();
    this.setOptions(options);
  }

  public setOptions(options: IndicatorOptions) {
    try {
      this.providerLabel = getProvider(options.api).getLabel(options);
    } catch (error) {
      this.options = undefined;
      this.providerLabel = `[${options.api}]`;
      this.onUpdateError(error);
      return;
    }

    const previous = this.options;
    this.options = options;
    if (
      previous === undefined ||
      previous.api !== options.api ||
      previous.base !== options.base ||
      previous.quote !== options.quote
    ) {
      this.onClearValue();
    }
  }

  public initLayout() {
    const layout = new St.BoxLayout();

    this.indicatorView = new St.Label({
      style_class: "indicator",
      y_align: Clutter.ActorAlign.CENTER,
    });

    this.statusView = new St.Label({
      style_class: "status",
      y_align: Clutter.ActorAlign.CENTER,
    });

    layout.add_child(this.statusView);
    layout.add_child(this.indicatorView);

    (this as unknown as ActorContainer).add_child(layout);

    this.popupItemStatus = new PopupMenu.PopupMenuItem("", {
      activate: false,
      can_focus: false,
      hover: false,
    });
    this.popupItemStatus.label.set_style("max-width: 12em;");
    this.popupItemStatus.label.clutter_text.set_line_wrap(true);
    (this.menu as PopupMenu.PopupMenu).addMenuItem(this.popupItemStatus);

    (this.menu as PopupMenu.PopupMenu).addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    this.popupItemSettings = new PopupMenu.PopupMenuItem("Settings");
    (this.menu as PopupMenu.PopupMenu).addMenuItem(this.popupItemSettings);
    const extRef = this.ext;
    this.popupItemSettings.connect("activate", () => {
      void Promise.resolve(extRef.openPreferences()).catch((error: unknown) => {
        extRef.getLogger().warn("Failed to open preferences", error);
      });
    });
  }

  public getChange(lastValue: number, newValue: number): "up" | "down" | "unchanged" {
    if (lastValue > newValue) {
      return "down";
    } else if (lastValue < newValue) {
      return "up";
    }
    return "unchanged";
  }

  public onUpdateStart() {
    if (this.lastUpdate === undefined) {
      this.displayStatus(symbols.refresh);
    }
  }

  public onUpdateError(error: unknown): void {
    if (this.indicatorView.text === "") {
      this.displayText("–");
    }
    this.displayStatus(symbols.error);
    this.updatePopupItemLabel(error);
  }

  public onClearValue() {
    this.lastUpdate = undefined;
    this.displayStatus(symbols.refresh);
    if (this.options !== undefined) {
      this.displayText(Format.format(undefined, this.options));
    }
    this.updatePopupItemLabel();
  }

  public onUpdatePriceData(priceData: ApiService.PriceData[]): void {
    const [p, p1] = priceData;
    const { options } = this;
    if (p === undefined || options === undefined) {
      return;
    }

    const change = p1 ? this.getChange(p1.value, p.value) : "unchanged";

    const statusToSymbol = {
      down: symbols.down,
      unchanged: " ",
      up: symbols.up,
    };

    let symbol = " ";
    if (options.show_change) {
      symbol = statusToSymbol[change];
      this.displayStatus(symbol);
    } else {
      this.statusView.hide();
    }

    this.displayText(Format.format(p.value, options));
    this.lastUpdate = p.date;
    this.updatePopupItemLabel();
  }

  public displayStatus(text: string): void {
    this.statusView.show();
    this.statusView.text = text;
  }

  public displayText(text: string): void {
    this.indicatorView.text = text;
  }

  public updatePopupItemLabel(err?: unknown): void {
    let text = this.providerLabel;
    if (this.lastUpdate !== undefined) {
      text += `\n${this.ext.gettext("Last received quote")}: ${this.lastUpdate.toLocaleString()}`;
    }
    if (err !== undefined) {
      text += `\n\n${(err instanceof HTTP.HTTPError ? err.format("\n\n") : String(err)).slice(0, 512)}`;
    }
    this.popupItemStatus.label.clutter_text.set_text(text);
  }
}

const RegisteredMarketIndicatorView = registerGObjectClass(MarketIndicatorView);

function hasOptions(
  indicator: InstanceType<typeof RegisteredMarketIndicatorView>,
): indicator is InstanceType<typeof RegisteredMarketIndicatorView> & ApiService.Subscriber {
  return indicator.options !== undefined;
}

class IndicatorCollection {
  private readonly settings: Gio.Settings;
  private indicators: InstanceType<typeof RegisteredMarketIndicatorView>[];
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

  public initDefaults() {
    this.settings.set_strv(
      INDICATORS_KEY,
      [Defaults].map((v) => JSON.stringify(v)),
    );
  }

  public updateIndicators() {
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
        let view: InstanceType<typeof RegisteredMarketIndicatorView> | undefined;
        try {
          view = new RegisteredMarketIndicatorView(this.ext, options);
          Main.panel.addToStatusArea(`bitcoin-market-indicator-${index}`, view);
          this.indicators.push(view);
        } catch (error: unknown) {
          view?.destroy();
          this.ext.getLogger().warn("Unable to create indicator", error);
        }
      }
    }

    ApiService.setSubscribers(this.indicators.filter(hasOptions), this.ext.metadata);
  }

  public removeAll() {
    this.indicators.forEach((i) => {
      i.destroy();
    });
    this.indicators = [];
  }

  public destroy() {
    this.removeAll();
    ApiService.setSubscribers([]);
    this.settings.disconnect(this.settingsChangedId);
  }
}

export default class BitcoinMarketsExtension extends Extension {
  public indicatorCollection: IndicatorCollection | null = null;

  public override enable(): void {
    try {
      this.indicatorCollection = new IndicatorCollection(this);
    } catch (error) {
      this.getLogger().warn("Unable to enable extension", error);
    }
  }

  public override disable(): void {
    this.indicatorCollection?.destroy();
    this.indicatorCollection = null;
    ApiService.destroy();
    removeAllTimeouts();
    HTTP.destroy();
  }
}
