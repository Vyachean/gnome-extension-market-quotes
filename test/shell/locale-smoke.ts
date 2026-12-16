import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import Gettext from "gettext";
import { PreferencesController } from "../../src/prefs/controller.js";
import { format } from "../../src/format/format.js";
import { assert } from "./assert.js";

const DOMAIN = "gnome-shell-market-quotes";
const [directory, expected] = ARGV;
assert(
  directory !== undefined && expected !== undefined,
  "Expected locale directory and translation",
);
Gettext.bindtextdomain(DOMAIN, directory);
const translate = (message: string): string => Gettext.dgettext(DOMAIN, message);
assert(translate("Indicators") === expected, "Catalog failed to load");
assert(
  format(12.34, { base: "BTC", format: "{bs}/{qs} {v}", quote: "TRY" }) ===
    `₿/₺ ${(12.34).toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`,
  "GNOME Intl currency symbol or precision behavior changed",
);
assert(
  format(12.34, { base: "BTC", format: "{bs}/{qs}", quote: "BTC" }) === "₿/₿",
  "Local Bitcoin symbol override unavailable",
);
assert(
  format(12.34, { base: "AZN", format: "{bs}/{qs}", quote: "GEL" }) ===
    `${new Intl.NumberFormat(undefined, { currency: "AZN", currencyDisplay: "narrowSymbol", maximumFractionDigits: 0, minimumFractionDigits: 0, style: "currency" }).formatToParts(1).find((part) => part.type === "currency")?.value}/${new Intl.NumberFormat(undefined, { currency: "GEL", currencyDisplay: "narrowSymbol", maximumFractionDigits: 0, minimumFractionDigits: 0, style: "currency" }).formatToParts(1).find((part) => part.type === "currency")?.value}`,
  "GNOME Intl fiat symbols unavailable",
);
Adw.init();
const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
settings.set_boolean("first-run", false);
settings.set_strv("indicators", ['{"api":"coinbase","base":"BTC","quote":"GEL"}']);
const page = new Adw.PreferencesPage({ title: translate("Indicators") });
// GNOME Shell supplies a native preferences window.
// oxlint-disable-next-line typescript/no-deprecated
const window = new Adw.PreferencesWindow();
// oxlint-disable-next-line typescript/no-deprecated
window.add(page);
const controller = new PreferencesController(settings, translate, page);
window.connect("close-request", () => controller.close(window));

function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

try {
  window.present();
  const widgets = [...descendants(page)];
  assert(
    widgets.some((widget) => widget instanceof Gtk.Button && widget.label === translate("Apply")),
    "Translated Apply button missing",
  );
  assert(
    widgets.some((widget) => widget instanceof Adw.EntryRow && widget.title === translate("Quote")),
    "Translated Quote entry missing",
  );
  assert(
    widgets.some(
      (widget) => widget instanceof Gtk.LinkButton && widget.label === translate("API Docs"),
    ),
    "Translated documentation link missing",
  );
  assert(
    widgets.some(
      (widget) =>
        widget instanceof Adw.EntryRow &&
        widget.title === translate("Format") &&
        widget.tooltip_text?.includes(translate("Quote currency code")) === true,
    ),
    "Translated format tooltip missing",
  );
  print("MARKET_QUOTES_LOCALE_SMOKE_OK");
} finally {
  window.destroy();
}
