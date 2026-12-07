import Adw from "gi://Adw";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import { PreferencesController } from "./controller.js";

type PreferencesWindow = Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0];

export default class BitcoinMarketsSettings extends ExtensionPreferences {
  public override fillPreferencesWindow(window: PreferencesWindow): Promise<void> {
    const page = new Adw.PreferencesPage({
      icon_name: "preferences-system-symbolic",
      title: this.gettext("Indicators"),
    });
    const controller = new PreferencesController(this.getSettings(), this.gettext.bind(this), page);
    window.connect("close-request", () => controller.close(window));
    // GNOME Shell 51 provides Adw.PreferencesWindow rather than PreferencesDialog.
    // oxlint-disable-next-line typescript/no-deprecated
    window.add(page);
    return Promise.resolve();
  }
}
