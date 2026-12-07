import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import { registerGObjectClass } from "../gjs.js";

import * as Format from "../format/format.js";
import { getProvider, Providers } from "../providers/index.js";

import * as BaseProviderConfigView from "./base-provider-config-view.js";

const { RegisteredComboBoxView: ComboBoxView, makeConfigRow } = BaseProviderConfigView;
import type { ConfigModel } from "./indicator-collection-model.js";
import { RegisteredIndicatorCollectionModel as IndicatorCollectionModel } from "./indicator-collection-model.js";
import type { GettextFunc } from "./gettext.js";

type PreferencesGroupWithWidgetAdd = Adw.PreferencesGroup & {
  add(child: Gtk.Widget): void;
};

export interface ComboBoxOptions {
  value: string;
  label: string;
  active: boolean;
}

function getMarginAll(v: number) {
  return {
    margin_bottom: v,
    margin_end: v,
    margin_start: v,
    margin_top: v,
  };
}

class IndicatorConfigView {
  public widget: Gtk.Box;
  private readonly indicatorConfig: ConfigModel;
  private readonly layoutIndicatorSettings: Gtk.Box;
  private readonly layoutProviderSettings: Gtk.Box;
  private apiConfigView: BaseProviderConfigView.BaseProviderConfigView | undefined;

  public constructor(
    private readonly gettext: GettextFunc,
    indicatorConfig: ConfigModel,
  ) {
    const margin = 8;

    this.indicatorConfig = indicatorConfig;

    this.widget = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
    });

    {
      const frame = new Gtk.Frame({
        label: this.gettext("Indicator Settings"),
        ...getMarginAll(margin),
      });
      this.layoutIndicatorSettings = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        ...getMarginAll(margin),
      });
      frame.set_child(this.layoutIndicatorSettings);
      this.widget.append(frame);
    }
    {
      const frame = new Gtk.Frame({
        label: this.gettext("Provider Settings"),
        ...getMarginAll(margin),
      });
      this.layoutProviderSettings = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        ...getMarginAll(margin),
      });
      frame.set_child(this.layoutProviderSettings);
      this.widget.append(frame);
    }

    this.addIndicatorSettings();

    this.selectApi(indicatorConfig.get("api"));
  }

  public addIndicatorSettings() {
    const layout = this.layoutIndicatorSettings;
    layout.append(this.confFormat());
    layout.append(this.confShowChange());
    layout.append(this.confProvider());
  }

  public selectApi(api: string) {
    const widget = this.layoutProviderSettings;
    const config = this.indicatorConfig;

    if (this.apiConfigView) {
      this.apiConfigView.destroy();
      this.apiConfigView = undefined;
    }

    try {
      this.apiConfigView = new BaseProviderConfigView.BaseProviderConfigView(
        this.gettext,
        api,
        widget,
        config,
      );
    } catch (error: unknown) {
      console.error(error);
    }
  }

  public destroy() {
    if (this.apiConfigView) {
      this.apiConfigView.destroy();
      this.apiConfigView = undefined;
    }
  }

  public confFormat(): Gtk.Widget {
    const format = this.indicatorConfig.get("format");

    const entry = new Gtk.Entry({
      text: format,
      tooltip_markup: Format.tooltipText(this.gettext),
    });

    entry.connect("changed", () => {
      try {
        this.indicatorConfig.set("format", entry.text);
        entry.remove_css_class("error");
      } catch {
        entry.add_css_class("error");
      }
    });

    return makeConfigRow(this.gettext("Format"), entry);
  }

  public confProvider(): Gtk.Widget {
    const preset = this.indicatorConfig.get("api");

    const options: ComboBoxOptions[] = Object.keys(Providers).map((name) => ({
      active: false,
      label: getProvider(name).apiName,
      value: name,
    }));

    options.forEach((o) => {
      if (o.value === preset) {
        o.active = true;
      }
    });

    const view = new ComboBoxView(options);

    view.connect((api) => {
      this.selectApi(api);
    });

    return makeConfigRow(this.gettext("Provider"), view.widget);
  }

  public confShowChange(): Gtk.Widget {
    const preset = this.indicatorConfig.get("show_change");

    const switchView = new Gtk.Switch({ active: preset });

    switchView.connect("notify::active", (obj) => {
      this.indicatorConfig.set("show_change", obj.active);
    });

    return makeConfigRow(this.gettext("Show Change"), switchView);
  }
}

class BitcoinMarketsSettingsWidget extends Gtk.Box {
  private readonly gettext: GettextFunc;
  private readonly store: InstanceType<typeof IndicatorCollectionModel>;
  private readonly configLayout?: Gtk.Box;
  private treeView?: Gtk.TreeView;
  private readonly selection?: Gtk.TreeSelection;
  private delButton?: Gtk.Button;
  private indicatorConfigView: IndicatorConfigView | null = null;

  public constructor(ext: ExtensionPreferences) {
    super({
      orientation: Gtk.Orientation.HORIZONTAL,
    });

    this.gettext = ext.gettext.bind(ext);
    this.store = new IndicatorCollectionModel(ext.getSettings());

    /* Sidebar (left) */

    const sidebar = new Gtk.Box({
      margin_bottom: 10,
      margin_end: 10,
      margin_start: 10,
      margin_top: 10,
      orientation: Gtk.Orientation.VERTICAL,
      width_request: 240,
    });

    sidebar.append(this.getTreeView());
    sidebar.append(this.getToolbar());

    this.append(sidebar);

    /* Config (right) */

    this.configLayout = new Gtk.Box({
      // Margin: 10,
      orientation: Gtk.Orientation.HORIZONTAL,
      hexpand: true,
      vexpand: true,
    });

    this.append(this.configLayout);

    /* Behavior */

    this.selection = this.treeView!.get_selection();
    this.selection.connect("changed", this.onSelectionChanged.bind(this));
  }

  public getTreeView(): Gtk.TreeView {
    this.treeView = new Gtk.TreeView({
      headers_visible: false,
      hexpand: false,
      model: this.store,
      reorderable: true,
      vexpand: true,
    });

    const label = new Gtk.TreeViewColumn({ title: "Label" });
    const renderer = new Gtk.CellRendererText();
    label.pack_start(renderer, true);
    label.add_attribute(renderer, "text", 0);
    this.treeView.insert_column(label, 0);

    return this.treeView;
  }

  public getToolbar(): Gtk.Box {
    const toolbar = new Gtk.Box({});

    /* New widget button with menu */
    const newButton = new Gtk.Button({ icon_name: "list-add-symbolic" });
    newButton.connect("clicked", this.addClicked.bind(this));
    toolbar.append(newButton);

    /* Delete button */
    const delButton = (this.delButton = new Gtk.Button({ icon_name: "list-remove-symbolic" }));
    delButton.connect("clicked", this.delClicked.bind(this));

    toolbar.append(delButton);

    this.updateToolbar();

    return toolbar;
  }

  public onSelectionChanged() {
    const [isSelected, , iter] = this.selection!.get_selected();

    if (isSelected && iter !== null) {
      try {
        this.showIndicatorConfig(this.store.getConfig(iter));
      } catch {
        this.showIndicatorConfig(null);
      }
    } else {
      this.showIndicatorConfig(null);
    }

    this.updateToolbar();
  }

  public showIndicatorConfig(indicatorConfig: ConfigModel | null) {
    if (this.indicatorConfigView) {
      this.indicatorConfigView.destroy();
      this.configLayout!.remove(this.indicatorConfigView.widget);
      this.indicatorConfigView = null;
    }

    if (indicatorConfig === null) {
      return;
    }

    this.indicatorConfigView = new IndicatorConfigView(this.gettext, indicatorConfig);
    this.configLayout!.append(this.indicatorConfigView.widget);
  }

  public updateToolbar() {
    let sensitive = false;

    if (this.selection) {
      const [isSelected] = this.selection.get_selected();
      sensitive = isSelected;
    }

    this.delButton!.set_sensitive(sensitive);
  }

  public addClicked() {
    this.store.append();
    this.updateToolbar();
  }

  public delClicked() {
    const [isSelected, , iter] = this.selection!.get_selected();

    if (isSelected && iter !== null) {
      this.store.remove(iter);
    }

    this.updateToolbar();
  }

  public destroyView() {
    this.indicatorConfigView?.destroy();
    this.indicatorConfigView = null;
  }
}

const RegisteredBitcoinMarketsSettingsWidget = registerGObjectClass(BitcoinMarketsSettingsWidget);

export default class BitcoinMarketsSettings extends ExtensionPreferences {
  public override async fillPreferencesWindow(
    window: Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0],
  ): Promise<void> {
    const page = new Adw.PreferencesPage();
    const gtkWidget = new RegisteredBitcoinMarketsSettingsWidget(this);

    const group = new Adw.PreferencesGroup();
    (group as PreferencesGroupWithWidgetAdd).add(gtkWidget);
    page.add(group);

    window.connect("close-request", () => {
      gtkWidget.destroyView();
      return false;
    });

    window.add(page);
  }
}
