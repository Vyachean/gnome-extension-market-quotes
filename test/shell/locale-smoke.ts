// oxlint-disable eslint/max-lines
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import Gettext from "gettext";
import { PreferencesController } from "../../src/prefs/controller.js";
import { format } from "../../src/format/format.js";
import {
  formatQuotePopup,
  formatQuotePopupDetails,
  quoteStatus,
} from "../../src/indicator-display.js";
import { parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";
import { checkCadenceLocale, checkCadenceLocaleGeometry } from "./prefs-cadence-locale.js";
import { horizontalBounds, logDraftGeometry } from "./layout-diagnostic.js";
import { checkProviderAndFormatHelp } from "./prefs-provider-help-smoke.js";
const DOMAIN = "gnome-shell-market-quotes";
const [directory, expected, language] = ARGV;
assert(
  directory !== undefined && expected !== undefined && language !== undefined,
  "Expected locale directory, translation and language code",
);
Gettext.bindtextdomain(DOMAIN, directory);
const translate = (message: string): string => Gettext.dgettext(DOMAIN, message);
assert(translate("Indicators") === expected, "Catalog failed to load");
const localizedPopup = formatQuotePopup(
  "Coinbase BTC/USD",
  { hasError: false, hasRate: true, refresh: "idle", stale: false },
  new Date(10_000),
  new Date("2026-12-18T00:00:00Z"),
  undefined,
  translate,
  {
    cadence: 3_600_000,
    cooldownIn: 0,
    deadlineIn: 0,
    dueIn: 2 * 60_000,
    inFlight: false,
    online: true,
    queued: false,
    restored: false,
  },
  610_000,
);
const translatedDuration = translate("%d min").replace("%d", "2");
const translatedNextAttempt = translate("Next attempt ≈in %s").replace("%s", translatedDuration);
assert(
  localizedPopup.includes(translatedNextAttempt),
  `${language}: popup next-attempt text is not localized`,
);
const localizedNoRate = quoteStatus(
  { hasError: false, hasRate: false, refresh: "cooldown", stale: false },
  translate,
);
assert(
  localizedNoRate === translate("Waiting for provider cooldown") &&
    localizedNoRate !== "Waiting for provider cooldown",
  `${language}: no-rate cooldown action is not localized`,
);
const localizedDetails = formatQuotePopupDetails(
  new Date("2026-12-18T12:00:00Z"),
  new Date("2026-12-18T00:00:00Z"),
  new Error("locale diagnostic"),
  translate,
);
assert(
  localizedDetails.some((line) => line.startsWith(`${translate("Reference rate date")}:`)),
  `${language}: reference date missing`,
);
assert(
  localizedDetails.some((line) => line.includes("locale diagnostic")),
  `${language}: diagnostics missing`,
);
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
window.connect("close-request", () => controller.close());
function settle(): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}
async function waitFor(condition: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    await new Promise<void>((resolve) => {
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
      });
    });
  }
  assert(condition(), message);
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
function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}
try {
  window.set_default_size(470, 700);
  window.present();
  await settle();
  assert(window.get_mapped(), "Translated preferences window not mapped");
  const width = window.get_width();
  const height = window.get_height();
  print(`LOCALE_WINDOW ${expected} width=${width} height=${height}`);
  assert(width > 0 && width <= 470, `Preferences window exceeded the 470px target: ${width}px`);
  const widgets = [...descendants(page)];
  const content = window.get_child();
  assert(content !== null, "Preferences window content missing");
  const reload = widgets.find(
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && widget.label === translate("Discard and reload"),
  );
  const formatEntry = widgets.find(
    (widget): widget is Adw.EntryRow =>
      widget instanceof Adw.EntryRow && widget.title === translate("Format"),
  );
  checkCadenceLocale(widgets, translate);
  const editor = widgets.find((widget) => widget instanceof Adw.ExpanderRow);
  assert(reload !== undefined, "Translated reload control missing");
  assert(formatEntry !== undefined && editor instanceof Adw.ExpanderRow, "Format editor missing");
  // The status row is the only draft surface: it reports pending invalid text and conflicts.
  const statusRow = widgets.find(
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow && reload.is_ancestor(widget),
  );
  assert(statusRow !== undefined, "Status row missing");
  formatEntry.text = "{unknown}";
  await waitFor(
    () =>
      statusRow.visible &&
      statusRow.title ===
        translate("Not saved: fix the highlighted values. Saved data is unchanged until then."),
    "Invalid format was not reported in the status row",
  );
  await settleAllocation([window, statusRow], content);
  logDraftGeometry("collapsed", expected, content, window, [{ name: "status", widget: statusRow }]);
  const collapsedBounds = [horizontalBounds(statusRow, content)];
  const collapsedContentWidth = content.get_width();
  editor.expanded = true;
  const cadenceControls = widgets.filter(
    (widget) =>
      (widget instanceof Gtk.Entry && widget.placeholder_text === translate("Amount")) ||
      (widget instanceof Adw.ActionRow && widget.title === translate("Update interval")) ||
      (widget instanceof Gtk.DropDown && widget.get_name() === "cadence-unit-selector"),
  );
  await settleAllocation([window, formatEntry, statusRow, ...cadenceControls], content);
  await settleAllocation([window, formatEntry, statusRow, ...cadenceControls], content);
  checkCadenceLocaleGeometry(widgets, translate, content, window);
  const allocatedWidth = formatEntry.get_width();
  assert(allocatedWidth > 0 && statusRow.get_width() > 0, "Expanded controls are not allocated");
  const expandedWidth = window.get_width();
  // Order controls are icon-only; their translated tooltips double as accessible names.
  const orderButtons = widgets.filter(
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button &&
      [translate("Move up"), translate("Move down"), translate("Remove")].includes(
        widget.tooltip_text ?? "",
      ),
  );
  assert(orderButtons.length === 3, "Translated indicator order buttons missing");
  logDraftGeometry("expanded", expected, content, window, [
    { name: "status", widget: statusRow },
    { name: "Format", widget: formatEntry },
    ...orderButtons.map((widget) => ({ name: widget.tooltip_text ?? "Order-button", widget })),
  ]);
  const bounds = [formatEntry, statusRow, ...orderButtons].map((widget) =>
    horizontalBounds(widget, content),
  );
  assert(
    expandedWidth > 0 && expandedWidth <= 480,
    `Expanded preferences window exceeded 480px: ${expandedWidth}px`,
  );
  assert(
    collapsedBounds.every((bound) => bound.left >= 0 && bound.right <= collapsedContentWidth),
    "Draft control exceeds collapsed content horizontal bounds",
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
  assert(
    settings.get_strv("indicators")[0] === initial,
    "Valid format was written before the quiet period",
  );
  await waitFor(() => {
    const [raw] = settings.get_strv("indicators");
    return raw !== undefined && parseIndicator(raw).format === "{q} {v}";
  }, "Valid format was not saved after the quiet period");
  assert(!statusRow.visible, "Saved format left a stale status row");
  assert(settings.get_strv("indicators").length === 1, "Format save changed indicator count");
  const [appliedRaw] = settings.get_strv("indicators");
  assert(
    appliedRaw !== undefined && parseIndicator(appliedRaw).format === "{q} {v}",
    "Persisted format did not parse to the saved value",
  );
  formatEntry.text = "{unknown}";
  assert(formatEntry.has_css_class("error"), "Invalid format has no field error state");
  assert(
    formatEntry.tooltip_text ===
      translate("Use documented placeholders and a format that produces visible output."),
    "Invalid format feedback was not localized",
  );
  await waitFor(
    () =>
      statusRow.visible &&
      statusRow.title ===
        translate("Not saved: fix the highlighted values. Saved data is unchanged until then."),
    "Invalid format status was not shown after the quiet period",
  );
  assert(settings.get_strv("indicators")[0] === appliedRaw, "Invalid format was written");
  // An external change while text is pending is reported, never overwritten, and offers a reload.
  settings.set_strv("indicators", [initial]);
  await waitFor(() => reload.visible, "External change did not offer the reload control");
  assert(
    statusRow.title ===
      translate(
        "Settings changed elsewhere. Reload saved values to see them; your pending edits were not saved.",
      ),
    "Conflict status was not localized",
  );
  let sawReload = false;
  for (const direction of [Gtk.DirectionType.TAB_FORWARD, Gtk.DirectionType.TAB_BACKWARD]) {
    for (let step = 0; step < 160 && !sawReload; step += 1) {
      if (!window.child_focus(direction)) {
        break;
      }
      const focus = window.get_focus();
      if (focus === reload) {
        sawReload = true;
        focusLabels.push(`Reload:${reload.label}`);
      } else if (focus !== null) {
        focusLabels.push(labelFocus(focus));
      }
    }
  }
  print(`LOCALE_FOCUS_EDITED ${expected} ${focusLabels.join(",")}`);
  assert(sawReload, "GTK tab traversal skipped the visible reload control");
  assert(reload.activate(), "Native GTK reload activation failed");
  let reloadedFormat: Adw.EntryRow | undefined;
  await waitFor(() => {
    reloadedFormat = [...descendants(page)].find(
      (widget): widget is Adw.EntryRow =>
        widget instanceof Adw.EntryRow && widget.title === translate("Format"),
    );
    return reloadedFormat?.text === parseIndicator(initial).format && !reload.visible;
  }, "Reload did not restore the stored format");
  assert(settings.get_strv("indicators")[0] === initial, "Reload changed persisted settings");
  settings.set_strv("indicators", [initial]);
  print(
    `LOCALE_ASSERTIONS ${expected} valid-edit=autosaved invalid-feedback=localized invalid-status=localized conflict-status=localized reload=ok restored=ok`,
  );
  // The conflict reload replaces the editor, so the earlier `widgets` snapshot can hold a detached Format row.
  const currentWidgets = [...descendants(page)];
  const restoredFormat = currentWidgets.find(
    (widget): widget is Adw.EntryRow =>
      widget instanceof Adw.EntryRow && widget.title === translate("Format"),
  );
  assert(restoredFormat !== undefined, "Restored Format editor missing");
  assert(
    currentWidgets.some(
      (widget) => widget instanceof Gtk.Button && widget.label === translate("Discard and reload"),
    ),
    "Translated reload button missing",
  );
  assert(
    currentWidgets.some(
      (widget) => widget instanceof Adw.EntryRow && widget.title === translate("Quote"),
    ),
    "Translated Quote entry missing",
  );
  assert(
    currentWidgets.some(
      (widget) => widget instanceof Gtk.LinkButton && widget.label === translate("API Docs"),
    ),
    "Translated documentation link missing",
  );
  // Format help is a nested disclosure beneath the field, not a hover-only tooltip.
  assert(
    currentWidgets.some(
      (widget) =>
        widget instanceof Adw.ExpanderRow &&
        widget.get_name() === "format-help" &&
        widget.title === translate("Format help"),
    ),
    "Translated format help disclosure missing",
  );
  assert(
    currentWidgets.some(
      (widget) =>
        widget instanceof Adw.ActionRow && widget.subtitle === translate("Quote currency code"),
    ),
    "Translated format help placeholder missing",
  );
  // Provider popup, expanded Format help and cadence/order geometry in this locale, on a fresh window.
  settings.set_strv("indicators", [initial]);
  await checkProviderAndFormatHelp(settings, translate, language);
  print("MARKET_QUOTES_LOCALE_SMOKE_OK");
} finally {
  settings.set_strv("indicators", [initial]);
  window.destroy();
}
