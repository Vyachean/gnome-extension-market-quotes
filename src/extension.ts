import type Gio from "gi://Gio";
import St from "gi://St";
import Clutter from "gi://Clutter";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { registerGObjectClass } from "./gjs.js";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import * as ApiService from "./ApiService.js";
import * as Format from "./format/Format.js";
import * as HTTP from "./HTTP.js";

import {
  parseIndicator,
  INDICATORS_KEY,
  FIRST_RUN_KEY,
  type IndicatorOptions,
} from "./settings.js";
import { getProvider } from "./providers/index.js";
import { removeAllTimeouts } from "./timeouts.js";
import { Defaults } from "./defaults.js";

const _Symbols = {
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
  options: IndicatorOptions | undefined;
  providerLabel!: string;
  private lastUpdate: Date | undefined;
  _indicatorView!: St.Label;
  _statusView!: St.Label;
  _popupItemStatus!: PopupMenuItemWithLabel;
  _popupItemSettings!: PopupMenu.PopupMenuItem;

  // Actor!: Clutter.Actor;

  constructor(
    private readonly ext: Extension,
    options: IndicatorOptions,
  ) {
    super(1, "Bitcoin Markets Indicator", false);
    this.providerLabel = "[providerlabel]";
    this._initLayout();
    this.setOptions(options);
  }

  setOptions(options: IndicatorOptions) {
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

  _initLayout() {
    const layout = new St.BoxLayout();

    this._indicatorView = new St.Label({
      style_class: "indicator",
      y_align: Clutter.ActorAlign.CENTER,
    });

    this._statusView = new St.Label({
      style_class: "status",
      y_align: Clutter.ActorAlign.CENTER,
    });

    layout.add_child(this._statusView);
    layout.add_child(this._indicatorView);

    (this as unknown as ActorContainer).add_child(layout);

    this._popupItemStatus = new PopupMenu.PopupMenuItem("", {
      activate: false,
      can_focus: false,
      hover: false,
    });
    this._popupItemStatus.label.set_style("max-width: 12em;");
    this._popupItemStatus.label.clutter_text.set_line_wrap(true);
    (this.menu as PopupMenu.PopupMenu).addMenuItem(this._popupItemStatus);

    (this.menu as PopupMenu.PopupMenu).addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    this._popupItemSettings = new PopupMenu.PopupMenuItem("Settings");
    (this.menu as PopupMenu.PopupMenu).addMenuItem(this._popupItemSettings);
    const extRef = this.ext;
    this._popupItemSettings.connect("activate", () => {
      void Promise.resolve(extRef.openPreferences()).catch((error: unknown) => {
        extRef.getLogger().warn("Failed to open preferences", error);
      });
    });
  }

  getChange(lastValue: number, newValue: number): "up" | "down" | "unchanged" {
    if (lastValue > newValue) {
      return "down";
    } else if (lastValue < newValue) {
      return "up";
    }
    return "unchanged";
  }

  onUpdateStart() {
    if (this.lastUpdate === undefined) {
      this._displayStatus(_Symbols.refresh);
    }
  }

  onUpdateError(error: unknown): void {
    if (this._indicatorView.text === "") {
      this._displayText("–");
    }
    this._displayStatus(_Symbols.error);
    this._updatePopupItemLabel(error);
  }

  onClearValue() {
    this.lastUpdate = undefined;
    this._displayStatus(_Symbols.refresh);
    if (this.options !== undefined) {
      this._displayText(Format.format(undefined, this.options));
    }
    this._updatePopupItemLabel();
  }

  onUpdatePriceData(priceData: ApiService.PriceData[]): void {
    const [p, p1] = priceData;
    const { options } = this;
    if (p === undefined || options === undefined) {
      return;
    }

    const change = p1 ? this.getChange(p1.value, p.value) : "unchanged";

    const _StatusToSymbol = {
      down: _Symbols.down,
      unchanged: " ",
      up: _Symbols.up,
    };

    let symbol = " ";
    if (options.show_change) {
      symbol = _StatusToSymbol[change];
      this._displayStatus(symbol);
    } else {
      this._statusView.hide();
    }

    this._displayText(Format.format(p.value, options));
    this.lastUpdate = p.date;
    this._updatePopupItemLabel();
  }

  _displayStatus(text: string): void {
    this._statusView.show();
    this._statusView.text = text;
  }

  _displayText(text: string): void {
    this._indicatorView.text = text;
  }

  _updatePopupItemLabel(err?: unknown): void {
    let text = this.providerLabel;
    if (this.lastUpdate !== undefined) {
      text += `\n${this.ext.gettext("Last received quote")}: ${this.lastUpdate.toLocaleString()}`;
    }
    if (err !== undefined) {
      text += `\n\n${(err instanceof HTTP.HTTPError ? err.format("\n\n") : String(err)).slice(0, 512)}`;
    }
    this._popupItemStatus.label.clutter_text.set_text(text);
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
  private _indicators: InstanceType<typeof RegisteredMarketIndicatorView>[];
  private readonly _settingsChangedId: number;

  constructor(private readonly ext: Extension) {
    this.settings = ext.getSettings();
    this._indicators = [];

    if (this.settings.get_boolean(FIRST_RUN_KEY)) {
      if (this.settings.get_strv(INDICATORS_KEY).length === 0) {
        this._initDefaults();
      }
      this.settings.set_boolean(FIRST_RUN_KEY, false);
    }

    const tryUpdateIndicators = () => {
      try {
        this._updateIndicators();
      } catch (error) {
        this.ext.getLogger().warn("Unable to update indicator", error);
      }
    };

    this._settingsChangedId = this.settings.connect("changed::indicators", tryUpdateIndicators);

    tryUpdateIndicators();
  }

  _initDefaults() {
    this.settings.set_strv(
      INDICATORS_KEY,
      [Defaults].map((v) => JSON.stringify(v)),
    );
  }

  _updateIndicators() {
    const arrOptions: IndicatorOptions[] = [];
    for (const raw of this.settings.get_strv(INDICATORS_KEY)) {
      try {
        arrOptions.push(parseIndicator(raw));
      } catch (error: unknown) {
        this.ext.getLogger().warn("Ignoring invalid indicator settings", error);
      }
    }

    if (arrOptions.length === this._indicators.length) {
      arrOptions.forEach((options, i) => {
        try {
          this._indicators[i]?.setOptions(options);
        } catch (error) {
          this.ext.getLogger().warn("Unable to update indicator", error);
        }
      });
    } else {
      this._removeAll();
      for (const [index, options] of arrOptions.entries()) {
        let view: InstanceType<typeof RegisteredMarketIndicatorView> | undefined;
        try {
          view = new RegisteredMarketIndicatorView(this.ext, options);
          Main.panel.addToStatusArea(`bitcoin-market-indicator-${index}`, view);
          this._indicators.push(view);
        } catch (error: unknown) {
          view?.destroy();
          this.ext.getLogger().warn("Unable to create indicator", error);
        }
      }
    }

    ApiService.setSubscribers(this._indicators.filter(hasOptions), this.ext.metadata);
  }

  _removeAll() {
    this._indicators.forEach((i) => {
      i.destroy();
    });
    this._indicators = [];
  }

  destroy() {
    this._removeAll();
    ApiService.setSubscribers([]);
    this.settings.disconnect(this._settingsChangedId);
  }
}

export default class BitcoinMarketsExtension extends Extension {
  _indicatorCollection: IndicatorCollection | null = null;

  override enable(): void {
    try {
      this._indicatorCollection = new IndicatorCollection(this);
    } catch (error) {
      this.getLogger().warn("Unable to enable extension", error);
    }
  }

  override disable(): void {
    this._indicatorCollection?.destroy();
    this._indicatorCollection = null;
    ApiService.destroy();
    removeAllTimeouts();
    HTTP.destroy();
  }
}
