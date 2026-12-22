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

async function settleAllocation(widgets: Gtk.Widget[], relativeTo: Gtk.Widget): Promise<void> {
  let previous = "";
  let stable = 0;
  const sample = async (attempt: number): Promise<boolean> => {
    await settle();
    const current = widgets
      .map((widget) => {
        const [ok, bounds] = widget.compute_bounds(relativeTo);
        return `${widget.get_width()}:${ok ? `${bounds.get_x()},${bounds.get_width()}` : "unmapped"}`;
      })
      .join("|");
    stable = current === previous ? stable + 1 : 0;
    if (stable >= 2) {
      return true;
    }
    previous = current;
    return attempt < 39 ? sample(attempt + 1) : false;
  };
  assert(await sample(0), "Preferences allocations did not settle");
}

function horizontalBounds(
  widget: Gtk.Widget,
  relativeTo: Gtk.Widget,
): { left: number; right: number } {
  const [ok, bounds] = widget.compute_bounds(relativeTo);
  assert(ok, "Essential control has no bounds relative to preferences window");
  return { left: bounds.get_x(), right: bounds.get_x() + bounds.get_width() };
}

function logDraftGeometry(
  phase: string,
  locale: string,
  content: Gtk.Widget,
  widgets: { name: string; widget: Gtk.Widget }[],
): void {
  const describe = (widget: Gtk.Widget | null): string => {
    if (widget === null) {
      return "unavailable";
    }
    const [ok, bounds] = widget.compute_bounds(content);
    return ok
      ? `${bounds.get_x()}-${bounds.get_x() + bounds.get_width()} (width=${bounds.get_width()}, allocated=${widget.get_width()})`
      : `unmapped (allocated=${widget.get_width()})`;
  };
  print(
    `LOCALE_GEOMETRY ${phase} ${locale} window=${window.get_width()}x${window.get_height()} content=${describe(content)} ${widgets.map(({ name, widget }) => `${name}=${describe(widget)}`).join(" ")}`,
  );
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
  assert(width > 0 && width <= 480, `Preferences window exceeded the 480px target: ${width}px`);
  const widgets = [...descendants(page)];
  const content = window.get_child();
  assert(content !== null, "Preferences window content missing");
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
  const actionRow = widgets.find(
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow &&
      widget.title === translate("Changes are saved only when you apply them."),
  );
  assert(actionRow !== undefined, "Draft action row missing");
  await settleAllocation([window, actionRow, apply, discard], content);
  logDraftGeometry("collapsed", expected, content, [
    { name: "action-row", widget: actionRow },
    { name: "Apply", widget: apply },
    { name: "Discard", widget: discard },
  ]);
  const collapsedBounds = [apply, discard].map((widget) => horizontalBounds(widget, content));
  assert(
    collapsedBounds.every((bound) => bound.left >= 0 && bound.right <= content.get_width()),
    "Draft control exceeds collapsed content horizontal bounds",
  );
  editor.expanded = true;
  await settleAllocation([window, formatEntry, apply, discard], content);
  const allocatedWidth = formatEntry.get_width();
  assert(
    allocatedWidth > 0 && apply.get_width() > 0 && discard.get_width() > 0,
    "Expanded controls are not allocated",
  );
  const expandedWidth = window.get_width();
  logDraftGeometry("expanded", expected, content, [
    { name: "action-row", widget: actionRow },
    { name: "Apply", widget: apply },
    { name: "Discard", widget: discard },
    { name: "Format", widget: formatEntry },
    ...widgets
      .filter(
        (widget): widget is Adw.ActionRow =>
          widget instanceof Adw.ActionRow && widget.title === translate("Indicator order"),
      )
      .map((widget) => ({ name: "Indicator-order", widget })),
  ]);
  const bounds = [formatEntry, apply, discard].map((widget) => horizontalBounds(widget, content));
  assert(
    expandedWidth > 0 && expandedWidth <= 480,
    `Expanded preferences window exceeded 480px: ${expandedWidth}px`,
  );
  assert(
    bounds.every((bound) => bound.left >= 0 && bound.right <= content.get_width()),
    "Essential control exceeds expanded content horizontal bounds",
  );

  const focusLabels: string[] = [];
  const isFormatFocus = (focus: Gtk.Widget): boolean =>
    focus === formatEntry || focus.is_ancestor(formatEntry);
  const labelFocus = (focus: Gtk.Widget): string => {
    if (isFormatFocus(focus)) {
      return `Format:${translate("Format")}`;
    }
    return focus.constructor.name;
  };
  let sawFormat = false;
  for (let step = 0; step < 160; step += 1) {
    if (!window.child_focus(Gtk.DirectionType.TAB_FORWARD)) {
      break;
    }
    const focus = window.get_focus();
    if (focus === null) {
      continue;
    }
    sawFormat = isFormatFocus(focus);
    focusLabels.push(labelFocus(focus));
    if (sawFormat) {
      break;
    }
  }
  print(`LOCALE_FOCUS_CLEAN ${expected} ${focusLabels.join(",")}`);
  assert(sawFormat, "GTK tab traversal skipped format editor in clean state");

  formatEntry.text = "{q} {v}";
  assert(apply.sensitive, "Valid format did not enable Apply");
  assert(settings.get_strv("indicators")[0] === initial, "Format edit saved before Apply");
  let sawApply = false;
  let sawDiscard = false;
  for (const direction of [Gtk.DirectionType.TAB_FORWARD, Gtk.DirectionType.TAB_BACKWARD]) {
    for (let step = 0; step < 160 && !(sawApply && sawDiscard); step += 1) {
      if (!window.child_focus(direction)) {
        break;
      }
      const focus = window.get_focus();
      if (focus === apply) {
        sawApply = true;
        focusLabels.push(`Apply:${apply.label}`);
      } else if (focus === discard) {
        sawDiscard = true;
        focusLabels.push(`Discard:${discard.label}`);
      } else if (focus !== null) {
        focusLabels.push(labelFocus(focus));
      }
    }
  }
  print(`LOCALE_FOCUS_EDITED ${expected} ${focusLabels.join(",")}`);
  assert(sawApply && sawDiscard, "GTK tab traversal skipped enabled Apply or Discard");
  formatEntry.text = "{unknown}";
  assert(formatEntry.has_css_class("error"), "Invalid format has no field error state");
  assert(
    formatEntry.tooltip_text ===
      translate("Use documented placeholders and a format that produces visible output."),
    "Invalid format feedback was not localized",
  );
  assert(!apply.sensitive, "Invalid format enabled Apply");
  formatEntry.text = "{q} {v}";
  assert(apply.activate(), "Native GTK Apply activation failed");
  await settle();
  assert(settings.get_strv("indicators")[0] !== initial, "Valid format Apply did not save");
  assert(settings.get_strv("indicators")[0]?.includes("{q} {v}") === true, "Applied format lost");
  assert(settings.get_strv("indicators").length === 1, "Apply changed indicator count");
  assert(
    settings.get_strv("indicators")[0]?.includes('"format":"{q} {v}"') === true,
    "Persisted format did not parse to the applied value",
  );
  formatEntry.text = "{bs} {v}";
  assert(apply.sensitive, "Second valid draft did not enable Apply");
  assert(discard.activate(), "Native GTK Discard activation failed");
  await settle();
  assert(
    settings.get_strv("indicators")[0]?.includes('"format":"{q} {v}"') === true,
    "Discard changed persisted settings",
  );
  const reloadedFormat = [...descendants(page)].find(
    (widget): widget is Adw.EntryRow =>
      widget instanceof Adw.EntryRow && widget.title === translate("Format"),
  );
  assert(reloadedFormat?.text === "{q} {v}", "Discard did not reload the applied format");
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
