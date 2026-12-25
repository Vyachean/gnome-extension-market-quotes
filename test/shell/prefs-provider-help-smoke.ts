// oxlint-disable eslint/max-lines
import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk";
import { PreferencesController } from "../../src/prefs/controller.js";
import { format, formatHelpRows } from "../../src/format/format.js";
import {
  translateProviderClass,
  translateProviderClassDescription,
} from "../../src/prefs/provider-class-labels.js";
import { providerDataClass } from "../../src/prefs/provider-classification.js";
import { getProvider, Providers } from "../../src/providers/index.js";
import { parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";
import { logDraftGeometry } from "./layout-diagnostic.js";

type Translate = (message: string) => string;

/** Longer than the controller's text quiet period, so a debounced write has time to happen. */
const COMMIT_QUIET_MS = 700;
/** Compact cadence controls: the unit abbreviation must stay narrow in the expanded row. */
const NARROW_UNIT_MAX_PX = 100;
/** Vertical centres of aligned controls may differ by at most this many pixels. */
const ALIGN_TOLERANCE_PX = 2;
/** Icon buttons share one size within a pixel of rounding. */
const ICON_TOLERANCE_PX = 1;
const FORMAT_EXAMPLE = "{b}/{q} {v}";
const FORMAT_EXAMPLE_VALUE = 1234.56;
const TARGET_PROVIDER = "bitstamp";
const KRAKEN = JSON.stringify({ api: "kraken", base: "BTC", format: "{q} {v}", quote: "USD" });
const COINBASE = JSON.stringify({
  api: "coinbase",
  base: "USD",
  format: "{b}/{q} {v}",
  quote: "GEL",
});

interface Box {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

function settle(): Promise<void> {
  return pause(100);
}

async function waitFor(condition: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle();
  }
  assert(condition(), message);
}

function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

function find<T extends Gtk.Widget>(
  root: Gtk.Widget,
  predicate: (widget: Gtk.Widget) => widget is T,
  description: string,
): T {
  const widget = [...descendants(root)].find((candidate) => predicate(candidate));
  assert(widget !== undefined, `Missing widget: ${description}`);
  return widget;
}

/** Finds a button by its visible label or, for icon-only buttons, by its translated tooltip. */
function button(root: Gtk.Widget, label: string): Gtk.Button {
  return find(
    root,
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && (widget.label === label || widget.tooltip_text === label),
    label,
  );
}

/** Top-level indicator editors; the nested Format help disclosure is excluded by its name. */
function rows(page: Gtk.Widget): Adw.ExpanderRow[] {
  return [...descendants(page)].filter(
    (widget): widget is Adw.ExpanderRow =>
      widget instanceof Adw.ExpanderRow && widget.get_name() !== "format-help",
  );
}

function box(widget: Gtk.Widget, relativeTo: Gtk.Widget, name: string): Box {
  const [ok, rect] = widget.compute_bounds(relativeTo);
  assert(ok && widget.get_mapped(), `${name} is not mapped`);
  return {
    bottom: rect.get_y() + rect.get_height(),
    left: rect.get_x(),
    right: rect.get_x() + rect.get_width(),
    top: rect.get_y(),
  };
}

function centreY(bounds: Box): number {
  return (bounds.top + bounds.bottom) / 2;
}

function assertAligned(boxes: readonly (readonly [string, Box])[], message: string): void {
  const [[, reference] = []] = boxes;
  assert(reference !== undefined, message);
  for (const [name, bounds] of boxes.slice(1)) {
    const delta = Math.abs(centreY(bounds) - centreY(reference));
    assert(delta <= ALIGN_TOLERANCE_PX, `${message}: ${name} is ${delta}px off centre`);
  }
}

function providerKeys(): string[] {
  return Object.keys(Providers).filter(
    (key) => key === "kraken" || (key !== "huobi" && !getProvider(key).retired),
  );
}

function providerLabelText(
  key: string,
  translate: Translate,
): {
  description: string;
  label: string;
} {
  const dataClass = providerDataClass(key);
  assert(dataClass !== undefined, `Provider ${key} has no data-type class`);
  return {
    description: translateProviderClassDescription(dataClass, translate),
    label: translateProviderClass(dataClass, translate),
  };
}

/** The popup is a popover owned by the combo row; activating the row opens it as Enter or Space would. */
function providerPopover(combo: Adw.ComboRow): Gtk.Popover {
  return find(
    combo,
    (widget): widget is Gtk.Popover => widget instanceof Gtk.Popover,
    "provider popover",
  );
}

async function checkProviderPopup(
  combo: Adw.ComboRow,
  content: Gtk.Widget,
  settings: Gio.Settings,
  translate: Translate,
  writes: () => number,
): Promise<void> {
  const keys = providerKeys();
  const baseline = writes();
  combo.activate();
  const popover = providerPopover(combo);
  await waitFor(() => popover.get_mapped(), "Provider popup did not open from the actual row");
  const list = find(
    popover,
    (widget): widget is Gtk.ListView => widget instanceof Gtk.ListView,
    "provider list",
  );
  for (const key of keys) {
    const { description, label } = providerLabelText(key, translate);
    const { apiName } = getProvider(key);
    const title = find(
      popover,
      (widget): widget is Gtk.Label => widget instanceof Gtk.Label && widget.label === apiName,
      `popup title ${apiName}`,
    );
    const subtitle = title.get_next_sibling();
    assert(subtitle instanceof Gtk.Label, `Popup subtitle missing for ${apiName}`);
    assert(subtitle.label === label, `Popup name for ${apiName} is ${subtitle.label}`);
    // GTK typings expose no accessible-description readback on labels; the tooltip is the observable copy.
    assert(
      subtitle.tooltip_text === description,
      `Popup tooltip for ${apiName} is not the full description`,
    );
    assert(
      subtitle.get_width() <= popover.get_width(),
      `Popup label for ${apiName} widens the popup`,
    );
  }
  const popupWidth = popover.get_width();
  assert(
    popupWidth > 0 && popupWidth <= content.get_width(),
    `Provider popup is ${popupWidth}px, wider than the ${content.get_width()}px preferences content`,
  );
  // Closing without choosing leaves the saved document untouched.
  popover.popdown();
  await waitFor(() => !popover.get_mapped(), "Provider popup did not close without a choice");
  assert(writes() === baseline, "Opening and closing the provider popup wrote settings");
  combo.activate();
  await waitFor(() => popover.get_mapped(), "Provider popup did not reopen");
  const target = keys.indexOf(TARGET_PROVIDER);
  assert(target !== -1 && target !== combo.selected, "Target provider fixture is invalid");
  list.emit("activate", target);
  await waitFor(() => combo.selected === target, "Chosen provider was not selected");
  await waitFor(() => !popover.get_mapped(), "Provider popup stayed open after a choice");
  await pause(COMMIT_QUIET_MS);
  const [raw] = settings.get_strv("indicators");
  assert(raw !== undefined, "Provider choice removed the indicator");
  const saved = parseIndicator(raw);
  assert(saved.api === TARGET_PROVIDER, `Saved provider is ${saved.api}, not ${TARGET_PROVIDER}`);
  assert(saved.update_interval === undefined, "Provider choice stored the provider default");
  assert(!raw.includes("update_interval"), "Provider default appears in the saved JSON");
  assert(writes() - baseline === 1, `Provider choice wrote ${writes() - baseline - 1} extra times`);
}

function checkFormatHelp(first: Adw.ExpanderRow, translate: Translate): Adw.ExpanderRow {
  const formatEntry = find(
    first,
    (widget): widget is Adw.EntryRow =>
      widget instanceof Adw.EntryRow && widget.title === translate("Format"),
    "Format",
  );
  assert(
    (formatEntry.tooltip_text ?? "") === "",
    "Format shows a hover tooltip in its valid state",
  );
  const help = find(
    first,
    (widget): widget is Adw.ExpanderRow =>
      widget instanceof Adw.ExpanderRow && widget.get_name() === "format-help",
    "format help",
  );
  assert((help.tooltip_text ?? "") === "", "Format help is hover-only");
  assert(help.title === translate("Format help"), "Format help title is not localized");
  return help;
}

async function checkFormatHelpExpanded(
  help: Adw.ExpanderRow,
  content: Gtk.Widget,
  translate: Translate,
): Promise<void> {
  help.expanded = true;
  await settle();
  const example = find(
    help,
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow && widget.title === translate("Example"),
    "format example",
  );
  const expectedValue = format(FORMAT_EXAMPLE_VALUE, {
    base: "BTC",
    format: FORMAT_EXAMPLE,
    quote: "USD",
  });
  assert(
    example.subtitle === `${FORMAT_EXAMPLE} → ${expectedValue}`,
    `Format example is ${example.subtitle}, not the rendered sample`,
  );
  const rowBounds: Box[] = [];
  for (const [placeholder, description] of formatHelpRows(translate)) {
    const placeholderRow = find(
      help,
      (widget): widget is Adw.ActionRow =>
        widget instanceof Adw.ActionRow && widget.title === placeholder,
      `format help row ${placeholder}`,
    );
    assert(
      placeholderRow.subtitle === description,
      `Format help text for ${placeholder} is not localized`,
    );
    rowBounds.push(box(placeholderRow, content, placeholder));
  }
  // Each precision range names its endpoints and a literal example, never a regex-like pattern.
  for (const prefix of ["v", "mv", "kv", "satv"]) {
    const range = find(
      help,
      (widget): widget is Adw.ActionRow =>
        widget instanceof Adw.ActionRow && widget.title === `{${prefix}0} … {${prefix}8}`,
      `precision range ${prefix}`,
    );
    // The middle precision is a literal placeholder, so translations keep the exact example text.
    assert(
      (range.subtitle ?? "").includes(`{${prefix}3}`),
      `Precision range ${prefix} lacks a literal example`,
    );
  }
  assert(
    rowBounds.every((bounds) => bounds.left >= 0 && bounds.right <= content.get_width()),
    "Format help text is clipped horizontally",
  );
}

async function checkFormatHelpKeyboard(
  help: Adw.ExpanderRow,
  formatEntry: Adw.EntryRow,
  window: Gtk.Window,
): Promise<void> {
  help.expanded = false;
  await waitFor(() => !help.expanded, "Format help did not collapse");
  formatEntry.grab_focus();
  let reached = false;
  for (let step = 0; step < 120 && !reached; step += 1) {
    if (!window.child_focus(Gtk.DirectionType.TAB_FORWARD)) {
      break;
    }
    const focus = window.get_focus();
    reached = focus !== null && (focus === help || help.is_ancestor(focus));
  }
  assert(reached, "Collapsed Format help is not keyboard reachable");
  assert(help.activate(), "Format help does not respond to keyboard activation");
  await waitFor(() => help.expanded, "Keyboard activation did not expand Format help");
  assert(help.activate(), "Format help does not respond to keyboard collapse");
  await waitFor(() => !help.expanded, "Keyboard activation did not collapse Format help");
}

function cadenceAmount(root: Gtk.Widget, translate: Translate): Gtk.Entry {
  return find(
    root,
    (widget): widget is Gtk.Entry =>
      widget instanceof Gtk.Entry && widget.placeholder_text === translate("Amount"),
    "cadence amount",
  );
}

function checkCadenceAndOrder(
  first: Adw.ExpanderRow,
  content: Gtk.Widget,
  translate: Translate,
  locale: string,
  window: Gtk.Window,
): void {
  const amount = cadenceAmount(first, translate);
  const unit = find(
    first,
    (widget): widget is Gtk.DropDown =>
      widget instanceof Gtk.DropDown && widget.get_name() === "cadence-unit-selector",
    "cadence unit",
  );
  const reset = button(first, "Reset to provider default");
  const unitBounds = box(unit, content, "unit");
  assert(unit.get_width() <= NARROW_UNIT_MAX_PX, `Cadence unit is ${unit.get_width()}px wide`);
  assertAligned(
    [
      ["amount", box(amount, content, "amount")],
      ["unit", unitBounds],
      ["reset", box(reset, content, "reset")],
    ],
    "Cadence amount, unit and reset are not vertically aligned",
  );
  const up = button(first, translate("Move up"));
  const down = button(first, translate("Move down"));
  const remove = button(first, translate("Remove"));
  const icons = [up, down, remove];
  for (const icon of icons) {
    assert(
      Math.abs(icon.get_width() - up.get_width()) <= ICON_TOLERANCE_PX &&
        Math.abs(icon.get_height() - up.get_height()) <= ICON_TOLERANCE_PX,
      "Order and remove icon buttons do not share one size",
    );
  }
  assertAligned(
    [
      ["move up", box(up, content, "move up")],
      ["move down", box(down, content, "move down")],
      ["remove", box(remove, content, "remove")],
    ],
    "Order and remove icon buttons are not centred",
  );
  // The first editor cannot move up and the last cannot move down.
  assert(!up.sensitive && down.sensitive, "First indicator move-up/move-down boundary is wrong");
  logDraftGeometry("provider-help", locale, content, window, [
    { name: "unit", widget: unit },
    { name: "reset", widget: reset },
  ]);
}

function capturePreferences(window: Gtk.Window, path: string): void {
  const paintable = new Gtk.WidgetPaintable({ widget: window.get_child() });
  const snapshot = Gtk.Snapshot.new();
  paintable.snapshot(snapshot, window.get_width(), window.get_height());
  const node = snapshot.to_node();
  const renderer = window.get_renderer();
  assert(node !== null && renderer !== null, "Preferences render node unavailable");
  const texture = renderer.render_texture(node, null);
  assert(texture.save_to_png(path), `Could not write expanded preferences capture ${path}`);
}

/** Real close and reopen: the saved document keeps only the provider choice, and the default stays unstored. */
async function reopenEditor(
  // oxlint-disable-next-line typescript/no-deprecated
  window: Adw.PreferencesWindow,
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  translate: Translate,
  shownAmount: string,
): Promise<PreferencesController> {
  const [raw] = settings.get_strv("indicators");
  assert(
    raw !== undefined && !raw.includes("update_interval"),
    "Close stored the provider default",
  );
  const reopenPage = new Adw.PreferencesPage({ title: translate("Indicators") });
  // oxlint-disable-next-line typescript/no-deprecated
  window.remove(page);
  // oxlint-disable-next-line typescript/no-deprecated
  window.add(reopenPage);
  const controller = new PreferencesController(settings, translate, reopenPage);
  const [reopened] = rows(reopenPage);
  assert(reopened !== undefined, "Reopened provider editor missing");
  reopened.expanded = true;
  await settle();
  assert(
    cadenceAmount(reopened, translate).text === shownAmount,
    "Reopen did not show the provider default",
  );
  const [afterReopen] = settings.get_strv("indicators");
  assert(
    afterReopen !== undefined && !afterReopen.includes("update_interval"),
    "Reopen stored the default",
  );
  return controller;
}

/** Optional expanded-preferences PNG; only the screenshot run sets the directory. */
function captureIfRequested(window: Gtk.Window, locale: string): void {
  const directory = GLib.getenv("PREFS_EXPANDED_CAPTURE_DIR");
  if (directory !== null && directory !== "") {
    capturePreferences(window, `${directory}/preferences-expanded-${locale}.png`);
  }
}

/**
 * Real GTK fixture: opens the provider popup, expands Format help and checks cadence/order geometry,
 * then closes and reopens the editor to prove the provider default is not stored.
 */
export async function checkProviderAndFormatHelp(
  settings: Gio.Settings,
  translate: Translate,
  locale: string,
): Promise<void> {
  const before = settings.get_strv("indicators");
  settings.set_strv("indicators", [KRAKEN, COINBASE]);
  let writeCount = 0;
  const settingsSignal = settings.connect("changed::indicators", () => {
    writeCount += 1;
  });
  const writes = (): number => writeCount;
  // oxlint-disable-next-line typescript/no-deprecated
  const window = new Adw.PreferencesWindow({ default_height: 700, default_width: 470 });
  const page = new Adw.PreferencesPage({ title: translate("Indicators") });
  // oxlint-disable-next-line typescript/no-deprecated
  window.add(page);
  let controller = new PreferencesController(settings, translate, page);
  window.connect("close-request", () => controller.close());
  window.present();
  try {
    await waitFor(() => window.get_mapped(), "Provider fixture window not mapped");
    const [first, second] = rows(page);
    assert(first !== undefined && second !== undefined, "Expected two indicator editors");
    first.expanded = true;
    await settle();
    const content = window.get_child();
    assert(content !== null, "Preferences content missing");
    const combo = find(
      first,
      (widget): widget is Adw.ComboRow =>
        widget instanceof Adw.ComboRow && widget.title === translate("Provider"),
      "Provider",
    );
    await checkProviderPopup(combo, content, settings, translate, writes);
    const formatEntry = find(
      first,
      (widget): widget is Adw.EntryRow =>
        widget instanceof Adw.EntryRow && widget.title === translate("Format"),
      "Format",
    );
    const help = checkFormatHelp(first, translate);
    await checkFormatHelpExpanded(help, content, translate);
    await checkFormatHelpKeyboard(help, formatEntry, window);
    checkCadenceAndOrder(first, content, translate, locale, window);
    second.expanded = true;
    await settle();
    first.expanded = false;
    await settle();
    const secondUp = button(second, translate("Move up"));
    const secondDown = button(second, translate("Move down"));
    assert(
      secondUp.sensitive && !secondDown.sensitive,
      "Last indicator move-down boundary is wrong",
    );
    second.expanded = false;
    first.expanded = true;
    await settle();
    const shownAmount = cadenceAmount(first, translate).text;
    controller.close();
    controller = await reopenEditor(window, page, settings, translate, shownAmount);
    captureIfRequested(window, locale);
    controller.close();
  } finally {
    controller.close();
    settings.disconnect(settingsSignal);
    settings.set_strv("indicators", before);
    window.destroy();
  }
}
