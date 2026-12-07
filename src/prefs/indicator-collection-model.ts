import Gtk from "gi://Gtk";
import GObject from "gi://GObject";
import type Gio from "gi://Gio";
import { registerGObjectClass } from "../gjs.js";

import { getProvider } from "../providers/index.js";
import { Defaults } from "../defaults.js";
import { parseIndicator, type IndicatorOptions } from "../settings.js";

const INDICATORS_KEY = "indicators";

export class ConfigModel {
  private attributes: IndicatorOptions;

  public constructor(
    private readonly listStore: Gtk.ListStore,
    private readonly iter: Gtk.TreeIter,
    private readonly column = 1,
  ) {
    this.attributes = parseIndicator(String(this.listStore.get_value(iter, this.column)));
  }

  public set<K extends keyof IndicatorOptions>(key: K, value: IndicatorOptions[K]): void {
    const candidate = parseIndicator(JSON.stringify({ ...this.attributes, [key]: value }));
    this.listStore.set_value(this.iter, this.column, JSON.stringify(candidate));
    this.attributes = candidate;
  }

  public get<K extends keyof IndicatorOptions>(key: K): IndicatorOptions[K] {
    return this.attributes[key];
  }
}

export class IndicatorCollectionModel extends Gtk.ListStore {
  private readonly settings: Gio.Settings;
  private readonly Columns = { CONFIG: 1, LABEL: 0 };

  public constructor(settings: Gio.Settings) {
    super();

    this.set_column_types([GObject.TYPE_STRING, GObject.TYPE_STRING]);

    this.settings = settings;

    this.reloadFromSettings();

    this.connect("row-changed", (_self, _path, iter) => {
      this.withLock(() => this.onRowChanged(iter));
    });
    this.connect("row-inserted", (_self, _path, iter) => {
      this.withLock(() => this.onRowInserted(iter));
    });
    this.connect("row-deleted", () => {
      this.withLock(() => this.writeSettings());
    });
    this.connect("rows-reordered", () => {
      this.withLock(() => this.writeSettings());
    });
  }

  private locked = false;

  private withLock(callback: () => void): void {
    if (this.locked) {
      return;
    }
    this.locked = true;
    try {
      callback();
    } finally {
      this.locked = false;
    }
  }

  public getConfig(iter: Gtk.TreeIter) {
    return new ConfigModel(this, iter, this.Columns.CONFIG);
  }

  public getLabel(raw: string): string {
    try {
      const config = parseIndicator(raw);
      return getProvider(config.api).getLabel(config);
    } catch {
      return "Invalid indicator configuration";
    }
  }

  private writeRow(iter: Gtk.TreeIter, raw: string): void {
    this.set_value(iter, this.Columns.LABEL, this.getLabel(raw));
    this.set_value(iter, this.Columns.CONFIG, raw);
  }

  public reloadFromSettings() {
    this.clear();

    const configs = this.settings.get_strv(INDICATORS_KEY);

    configs.forEach((json) => {
      this.writeRow(this.append(), json);
    });
  }

  public writeSettings() {
    const [first, iter] = this.get_iter_first();
    let res = first;
    const configs: string[] = [];

    while (res) {
      configs.push(String(this.get_value(iter, this.Columns.CONFIG)));
      res = this.iter_next(iter);
    }

    this.settings.set_strv(INDICATORS_KEY, configs);
  }

  public onRowChanged(iter: Gtk.TreeIter): void {
    const config = String(this.get_value(iter, this.Columns.CONFIG));
    this.set_value(iter, this.Columns.LABEL, this.getLabel(config));
    this.writeSettings();
  }

  public onRowInserted(iter: Gtk.TreeIter): void {
    this.writeRow(iter, JSON.stringify(Defaults));
    this.writeSettings();
  }
}

export const RegisteredIndicatorCollectionModel = registerGObjectClass(IndicatorCollectionModel);
