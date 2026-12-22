import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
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
const initial = '{"api":"coinbase","base":"BTC","quote":"GEL"}';
settings.set_strv("indicators", [initial]);
const page = new Adw.PreferencesPage({ title: translate("Indicators") });
// GNOME Shell supplies a native preferences window.
// oxlint-disable-next-line typescript/no-deprecated
const window = new Adw.PreferencesWindow();
// oxlint-disable-next-line typescript/no-deprecated
window.add(page);
const controller = new PreferencesController(settings, translate, page);
window.connect("close-request", () => controller.close(window));

function settle(): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

try {
  window.set_default_size(480, 700);
  window.present();
  await settle();
  assert(window.get_mapped(), "Translated preferences window not mapped");
  const width = window.get_width();
  const height = window.get_height();
  print(`LOCALE_WINDOW ${expected} width=${width} height=${height}`);
  assert(width <= 480, `Preferences window exceeded the 480px target: ${width}px`);
  const widgets = [...descendants(page)];
  const apply = widgets.find(
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && widget.label === translate("Apply"),
  );
  const discard = widgets.find(
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && widget.label === translate("Discard and reload"),
  );
  const formatEntry = widgets.find(
    (widget): widget is Adw.EntryRow =>
      widget instanceof Adw.EntryRow && widget.title === translate("Format"),
  );
  const editor = widgets.find((widget) => widget instanceof Adw.ExpanderRow);
  assert(apply !== undefined && discard !== undefined, "Translated draft controls missing");
  assert(formatEntry !== undefined && editor instanceof Adw.ExpanderRow, "Format editor missing");
  editor.expanded = true;
  await settle();
  const allocatedWidth = formatEntry.get_width();
  assert(allocatedWidth > 0, "Format entry has no allocated width");
  assert(apply.get_width() > 0 && discard.get_width() > 0, "Draft controls are not allocated");
  print(
    `LOCALE_ALLOCATION ${expected} format=${allocatedWidth} apply=${apply.get_width()} discard=${discard.get_width()}`,
  );

  const focusLabels: string[] = [];
  let sawFormat = false;
  let sawApply = false;
  let sawDiscard = false;
  for (let step = 0; step < 160; step += 1) {
    if (!window.child_focus(Gtk.DirectionType.TAB_FORWARD)) {
      break;
    }
    const focus = window.get_focus();
    if (focus === null) {
      continue;
    }
    let label = focus.constructor.name;
    if (focus === formatEntry || formatEntry.is_ancestor(focus)) {
      label = `Format:${translate("Format")}`;
      sawFormat = true;
    } else if (focus === apply) {
      label = `Apply:${apply.label}`;
      sawApply = true;
    } else if (focus === discard) {
      label = `Discard:${discard.label}`;
      sawDiscard = true;
    }
    focusLabels.push(label);
    if (sawFormat && sawApply && sawDiscard) {
      break;
    }
  }
  print(`LOCALE_FOCUS ${expected} ${focusLabels.join(",")}`);
  assert(sawFormat && sawApply && sawDiscard, "GTK tab traversal skipped format or draft controls");

  formatEntry.text = "{q} {v}";
  assert(apply.sensitive, "Valid format did not enable Apply");
  assert(settings.get_strv("indicators")[0] === initial, "Format edit saved before Apply");
  formatEntry.text = "{unknown}";
  assert(formatEntry.has_css_class("error"), "Invalid format has no field error state");
  assert(
    formatEntry.tooltip_text ===
      translate("Use documented placeholders and a format that produces visible output."),
    "Invalid format feedback was not localized",
  );
  assert(!apply.sensitive, "Invalid format enabled Apply");
  formatEntry.text = "{q} {v}";
  apply.emit("clicked");
  await settle();
  assert(settings.get_strv("indicators")[0] !== initial, "Valid format Apply did not save");
  assert(settings.get_strv("indicators")[0]?.includes("{q} {v}") === true, "Applied format lost");
  assert(settings.get_strv("indicators").length === 1, "Apply changed indicator count");
  settings.set_strv("indicators", [initial]);
  print(
    `LOCALE_ASSERTIONS ${expected} valid-edit=ok invalid-feedback=localized apply-disabled=ok explicit-apply=ok restored=ok`,
  );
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
  settings.set_strv("indicators", [initial]);
  window.destroy();
}
