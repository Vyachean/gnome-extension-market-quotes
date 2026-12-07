import Gtk from "gi://Gtk";
import GLib from "gi://GLib";

import type * as BaseProvider from "../providers/base-provider.js";
import { getProvider } from "../providers/index.js";
import { validateSymbol } from "../validation.js";

import type { ComboBoxOptions } from "./prefs.js";
import type { ConfigModel } from "./indicator-collection-model.js";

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
  public readonly widget: Gtk.DropDown;
  private readonly options: ComboBoxOptions[];

  public constructor(options: ComboBoxOptions[]) {
    this.options = options;
    this.widget = Gtk.DropDown.new_from_strings(options.map((option) => option.label));
    const selected = options.findIndex((option) => option.active);
    if (selected !== -1) {
      this.widget.set_selected(selected);
    }
  }

  public connect(callback: (api: string) => void): void {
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
  private readonly api: string;
  private readonly provider: BaseProvider.Api;
  private readonly configWidget: Gtk.Box;
  private readonly indicatorConfig: ConfigModel;
  private widgets: Gtk.Widget[];
  private debounceCancels: (() => void)[];

  public constructor(
    gettext: GettextFunc,
    api: string,
    configWidget: Gtk.Box,
    indicatorConfig: ConfigModel,
  ) {
    this.gettext = gettext;
    this.api = api;
    this.provider = getProvider(api);
    this.configWidget = configWidget;
    this.indicatorConfig = indicatorConfig;
    this.widgets = [];
    this.debounceCancels = [];
    this.setDefaults(indicatorConfig);
    this.setApiDefaults(indicatorConfig);
    this.initWidgets();
  }

  public initWidgets() {
    this.addBaseEntry();
    this.addQuoteEntry();
    this.addHelp();
  }

  public setDefaults(config: ConfigModel) {
    config.set("show_change", config.get("show_change"));
  }

  public setApiDefaults(config: ConfigModel) {
    if (config.get("api") !== this.api) {
      config.set("api", this.api);
    }
  }

  public addConfigWidget(w: Gtk.Widget) {
    this.configWidget.append(w);
    this.widgets.push(w);
  }

  public addRow(label: string, widget: Gtk.Widget) {
    const rowWidget = makeConfigRow(label, widget);
    this.addConfigWidget(rowWidget);
    return rowWidget;
  }

  public addBaseEntry() {
    return this.addSymbolEntry(this.gettext("Base"), "base", "BTC");
  }

  public addQuoteEntry() {
    return this.addSymbolEntry(this.gettext("Quote"), "quote", "USD");
  }

  public addSymbolEntry(label: string, key: "base" | "quote", defaultValue: string) {
    const entry = new Gtk.Entry({
      text: this.indicatorConfig.get(key) || defaultValue,
    });
    const { callback, cancel } = debounce(500, () => {
      try {
        const symbol = validateSymbol(entry.text.trim());
        this.indicatorConfig.set(key, symbol.toUpperCase());
        entry.remove_css_class("error");
      } catch {
        entry.add_css_class("error");
      }
    });
    entry.connect("changed", callback);
    this.debounceCancels.push(cancel);

    const rowWidget = this.addRow(label, entry);

    return { entry, rowWidget };
  }

  public addHelp() {
    const { apiDocs } = this.provider;
    if (!apiDocs) {
      console.log(new Error(`no apiDocs for ${this.api}`));
      return;
    }

    const helpText = apiDocs.map(([label, url]) => `<a href="${url}">${label}</a>`).join(", ");

    this.addRow(
      this.gettext("Help"),
      new Gtk.Label({
        label: helpText,
        use_markup: true,
      }),
    );
    /*
    ApiDocs.forEach(([label, url]) => {
      this.addConfigWidget(
        new Gtk.Label({
          label: `<a href="${url}">${label}</a>`,
          use_markup: true,
          margin_bottom: 8
        })
      );
    });
    */
  }

  public destroy() {
    this.debounceCancels.forEach((cancel) => {
      cancel();
    });
    this.debounceCancels = [];
    this.widgets.forEach((widget) => {
      this.configWidget.remove(widget);
    });
    this.widgets = [];
  }
}
