import Gtk from "gi://Gtk";
import GLib from "gi://GLib";

import type * as BaseProvider from "../providers/BaseProvider.js";
import { getProvider } from "../providers/index.js";
import { validateSymbol } from "../validation.js";

import type { ComboBoxOptions } from "./prefs.js";
import type { ConfigModel } from "./IndicatorCollectionModel.js";

export function makeConfigRow(description: string, widget: Gtk.Widget): Gtk.Widget {
  const box = new Gtk.Box({
    hexpand: true,
    margin_bottom: 8,
    orientation: Gtk.Orientation.HORIZONTAL,
    vexpand: false,
  });

  const label = new Gtk.Label({
    hexpand: true,
    label: description,
    vexpand: true,
    xalign: 0,
  });

  box.append(label);
  box.append(widget);

  return box;
}

function debounce(
  milliseconds: number,
  func: () => void,
): { callback: () => void; cancel: () => void } {
  let tag: number | null = null;
  return {
    callback: () => {
      if (tag !== null) {
        GLib.source_remove(tag);
      }
      tag = GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        tag = null;
        func();
        return GLib.SOURCE_REMOVE;
      });
    },
    cancel: () => {
      if (tag !== null) {
        GLib.source_remove(tag);
        tag = null;
        func();
      }
    },
  };
}

export class ComboBoxView {
  readonly widget: Gtk.DropDown;
  private readonly options: ComboBoxOptions[];

  constructor(options: ComboBoxOptions[]) {
    this.options = options;
    this.widget = Gtk.DropDown.new_from_strings(options.map((option) => option.label));
    const selected = options.findIndex((option) => option.active);
    if (selected !== -1) {
      this.widget.set_selected(selected);
    }
  }

  connect(callback: (api: string) => void): void {
    this.widget.connect("notify::selected", () => {
      const option = this.options[this.widget.get_selected()];
      if (option !== undefined) {
        callback(option.value);
      }
    });
  }
}

export const RegisteredComboBoxView = ComboBoxView;

type GettextFunc = (s: string) => string;

export class BaseProviderConfigView {
  private readonly gettext: GettextFunc;
  private readonly _api: string;
  private readonly _provider: BaseProvider.Api;
  private readonly _configWidget: Gtk.Box;
  private readonly _indicatorConfig: ConfigModel;
  private _widgets: Gtk.Widget[];
  private _debounceCancels: (() => void)[];

  constructor(
    gettext: GettextFunc,
    api: string,
    configWidget: Gtk.Box,
    indicatorConfig: ConfigModel,
  ) {
    this.gettext = gettext;
    this._api = api;
    this._provider = getProvider(api);
    this._configWidget = configWidget;
    this._indicatorConfig = indicatorConfig;
    this._widgets = [];
    this._debounceCancels = [];
    this._setDefaults(indicatorConfig);
    this._setApiDefaults(indicatorConfig);
    this._initWidgets();
  }

  _initWidgets() {
    this._addBaseEntry();
    this._addQuoteEntry();
    this._addHelp();
  }

  _setDefaults(config: ConfigModel) {
    config.set("show_change", config.get("show_change"));
  }

  _setApiDefaults(config: ConfigModel) {
    if (config.get("api") !== this._api) {
      config.set("api", this._api);
    }
  }

  _addConfigWidget(w: Gtk.Widget) {
    this._configWidget.append(w);
    this._widgets.push(w);
  }

  _addRow(label: string, widget: Gtk.Widget) {
    const rowWidget = makeConfigRow(label, widget);
    this._addConfigWidget(rowWidget);
    return rowWidget;
  }

  _addBaseEntry() {
    return this._addSymbolEntry(this.gettext("Base"), "base", "BTC");
  }

  _addQuoteEntry() {
    return this._addSymbolEntry(this.gettext("Quote"), "quote", "USD");
  }

  _addSymbolEntry(label: string, key: "base" | "quote", defaultValue: string) {
    const entry = new Gtk.Entry({
      text: this._indicatorConfig.get(key) || defaultValue,
    });
    const { callback, cancel } = debounce(500, () => {
      try {
        const symbol = validateSymbol(entry.text.trim());
        this._indicatorConfig.set(key, symbol.toUpperCase());
        entry.remove_css_class("error");
      } catch {
        entry.add_css_class("error");
      }
    });
    entry.connect("changed", callback);
    this._debounceCancels.push(cancel);

    const rowWidget = this._addRow(label, entry);

    return { entry, rowWidget };
  }

  _addHelp() {
    const { apiDocs } = this._provider;
    if (!apiDocs) {
      console.log(new Error(`no apiDocs for ${this._api}`));
      return;
    }

    const helpText = apiDocs.map(([label, url]) => `<a href="${url}">${label}</a>`).join(", ");

    this._addRow(
      this.gettext("Help"),
      new Gtk.Label({
        label: helpText,
        use_markup: true,
      }),
    );
    /*
    ApiDocs.forEach(([label, url]) => {
      this._addConfigWidget(
        new Gtk.Label({
          label: `<a href="${url}">${label}</a>`,
          use_markup: true,
          margin_bottom: 8
        })
      );
    });
    */
  }

  destroy() {
    this._debounceCancels.forEach((cancel) => {
      cancel();
    });
    this._debounceCancels = [];
    this._widgets.forEach((widget) => {
      this._configWidget.remove(widget);
    });
    this._widgets = [];
  }
}
