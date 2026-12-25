// oxlint-disable eslint/max-lines
import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GdkX11 from "gi://GdkX11";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk";
import { PreferencesController } from "../../src/prefs/controller.js";
import { format, formatHelpRows } from "../../src/format/format.js";
import {
  translateProviderClass,
  translateProviderClassDescription,
} from "../../src/prefs/provider-class-labels.js";
import { chosenCadenceUnit, convertCadenceAmount } from "../../src/prefs/cadence-utils.js";
import { providerDataClass } from "../../src/prefs/provider-classification.js";
import { getProvider, Providers } from "../../src/providers/index.js";
import { parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";
import { logDraftGeometry } from "./layout-diagnostic.js";
import { xdotool } from "./xdotool.js";

type Translate = (message: string) => string;

interface Mounted {
  readonly controller: PreferencesController;
  readonly page: Adw.PreferencesPage;
  // oxlint-disable-next-line typescript/no-deprecated
  readonly window: Adw.PreferencesWindow;
}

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
/** Real Tab presses allowed from the Format field before the Format help header must be focused. */
const FORMAT_HELP_TAB_LIMIT = 20;
/** Minimum wait before a second pointer click, longer than GTK's default double-click interval. */
const DOUBLE_CLICK_MIN_PAUSE_MS = 600;
/** Extra margin added to the queried gtk-double-click-time so the second click is never a double click. */
const DOUBLE_CLICK_MARGIN_MS = 200;
/** Space kept above the Format help header when the screenshot scrolls it into view. */
const CAPTURE_TOP_MARGIN_PX = 12;
/** Unique X11 title so xdotool can find exactly this fixture window. */
const FIXTURE_WINDOW_TITLE = "Market Quotes Provider Fixture";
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

/**
 * Waits until every widget has a nonzero allocation that is unchanged across two polls.
 * Mapping happens before layout, so a mapped popup can still report 0px for a while.
 */
async function waitForSettledSizes(widgets: readonly Gtk.Widget[], message: string): Promise<void> {
  let previous = "";
  await waitFor(() => {
    const current = widgets
      .map((widget) => `${widget.get_width()}x${widget.get_height()}`)
      .join(" ");
    const allocated = widgets.every((widget) => widget.get_width() > 0 && widget.get_height() > 0);
    const settled = allocated && current === previous;
    previous = current;
    return settled;
  }, message);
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

function sizeOf(widget: Gtk.Widget | null | undefined): string {
  return widget === null || widget === undefined
    ? "none"
    : `${widget.get_width()}x${widget.get_height()}`;
}

/** Logs the popup's own native surface, list and content allocation before any row is checked. */
function logPopupGeometry(
  locale: string,
  combo: Adw.ComboRow,
  popover: Gtk.Popover,
  list: Gtk.ListView,
  content: Gtk.Widget,
  window: Gtk.Window,
): void {
  const popupSurface = popover.get_native()?.get_surface();
  const windowSurface = window.get_surface();
  print(
    `PROVIDER_POPUP_GEOMETRY ${locale} popover=${sizeOf(popover)} popupSurface=${popupSurface === null || popupSurface === undefined ? "none" : `${popupSurface.get_width()}x${popupSurface.get_height()}`} list=${sizeOf(list)} content=${sizeOf(content)} windowSurface=${windowSurface === null ? "none" : `${windowSurface.get_width()}x${windowSurface.get_height()}`} popoverMapped=${popover.get_mapped()} listMapped=${list.get_mapped()} row=${combo.get_width()} window=${sizeOf(window)}`,
  );
}

/** Bounds of a mapped, allocated widget relative to the list viewport; undefined while it is not shown. */
function listBounds(widget: Gtk.Widget, list: Gtk.ListView): Box | undefined {
  if (!widget.get_mapped() || widget.get_width() <= 0 || widget.get_height() <= 0) {
    return undefined;
  }
  const [ok, rect] = widget.compute_bounds(list);
  if (!ok) {
    return undefined;
  }
  return {
    bottom: rect.get_y() + rect.get_height(),
    left: rect.get_x(),
    right: rect.get_x() + rect.get_width(),
    top: rect.get_y(),
  };
}

/** The title label of a provider row, only when GTK has realized it and it is shown in the viewport. */
function shownTitle(
  popover: Gtk.Widget,
  list: Gtk.ListView,
  apiName: string,
  fullyVisible: boolean,
): Gtk.Label | undefined {
  const title = [...descendants(popover)].find(
    (widget): widget is Gtk.Label => widget instanceof Gtk.Label && widget.label === apiName,
  );
  const bounds = title === undefined ? undefined : listBounds(title, list);
  if (title === undefined || bounds === undefined) {
    return undefined;
  }
  const inside = fullyVisible
    ? bounds.left >= 0 &&
      bounds.top >= 0 &&
      bounds.right <= list.get_width() &&
      bounds.bottom <= list.get_height()
    : bounds.right > 0 &&
      bounds.bottom > 0 &&
      bounds.left < list.get_width() &&
      bounds.top < list.get_height();
  return inside ? title : undefined;
}

/** Asserts a shown row's title, localized type name, full tooltip and visible label width. */
function assertRowText(
  popover: Gtk.Popover,
  key: string,
  title: Gtk.Label,
  translate: Translate,
): void {
  const { description, label } = providerLabelText(key, translate);
  const { apiName } = getProvider(key);
  const subtitle = title.get_next_sibling();
  assert(subtitle instanceof Gtk.Label, `Popup subtitle missing for ${apiName}`);
  assert(subtitle.label === label, `Popup name for ${apiName} is ${subtitle.label}`);
  // GTK typings expose no accessible-description readback on labels; the tooltip is the observable copy.
  assert(
    subtitle.tooltip_text === description,
    `Popup tooltip for ${apiName} is not the full description`,
  );
  assert(
    subtitle.get_mapped() &&
      subtitle.get_width() > 0 &&
      subtitle.get_width() <= popover.get_width(),
    `Popup label for ${apiName} is ${subtitle.get_width()}px in a ${popover.get_width()}px popup`,
  );
}

/**
 * Every provider has a non-empty pure classification (label and tooltip). GTK ListView realizes only
 * the rows near the viewport, so the widget checks apply to the rows genuinely shown right now; offscreen
 * rows are neither required nor failed. Returns how many shown rows were verified.
 */
function checkPopupLabels(
  popover: Gtk.Popover,
  list: Gtk.ListView,
  keys: readonly string[],
  translate: Translate,
): number {
  let shown = 0;
  for (const key of keys) {
    const { description, label } = providerLabelText(key, translate);
    assert(label !== "" && description !== "", `Provider ${key} has an empty label or tooltip`);
    const title = shownTitle(popover, list, getProvider(key).apiName, false);
    if (title !== undefined) {
      assertRowText(popover, key, title, translate);
      shown += 1;
    }
  }
  assert(shown > 0, "No provider row is genuinely shown in the popup viewport");
  return shown;
}

/**
 * Scrolls the real ListView so the target row is inside the viewport, without moving focus or selection
 * (the mouse path must not depend on any synthetic focus). Then waits until its row is fully shown and
 * verifies its text and tooltip.
 */
async function scrollToTarget(
  popover: Gtk.Popover,
  list: Gtk.ListView,
  keys: readonly string[],
  translate: Translate,
): Promise<Gtk.Label> {
  const target = keys.indexOf(TARGET_PROVIDER);
  assert(target !== -1, "Target provider fixture is invalid");
  const { apiName } = getProvider(TARGET_PROVIDER);
  list.scroll_to(target, Gtk.ListScrollFlags.NONE, null);
  await waitFor(
    () => shownTitle(popover, list, apiName, true) !== undefined,
    `${apiName} row never became mapped inside the list viewport`,
  );
  const title = shownTitle(popover, list, apiName, true);
  assert(title !== undefined, `${apiName} row vanished from the list viewport`);
  assertRowText(popover, TARGET_PROVIDER, title, translate);
  return title;
}

/**
 * Index of the provider whose row contains GTK's keyboard focus inside the list, or -1 when none does.
 * GTK's `a.is_ancestor(b)` means a lies inside b, so the title must lie inside the focused widget.
 * The focus must be inside the list (not the list or popover itself), and exactly one shown title may
 * lie inside it: a container holding several rows is not a row.
 */
function focusedProviderIndex(
  window: Gtk.Window,
  popover: Gtk.Popover,
  list: Gtk.ListView,
  keys: readonly string[],
): number {
  const focus = window.get_focus();
  if (focus === null || focus === list || !focus.is_ancestor(list)) {
    return -1;
  }
  const matches = keys.flatMap((key, index) => {
    const title = shownTitle(popover, list, getProvider(key).apiName, false);
    const inside = title !== undefined && (title === focus || title.is_ancestor(focus));
    return inside ? [index] : [];
  });
  return matches.length === 1 ? (matches[0] ?? -1) : -1;
}

/** One-line state of focus and both selections, logged before and after each real input. */
function selectionState(
  label: string,
  window: Gtk.Window,
  combo: Adw.ComboRow,
  list: Gtk.ListView,
  popover: Gtk.Popover,
  keys: readonly string[],
): string {
  const focus = window.get_focus();
  const model = list.get_model();
  const listSelected = model instanceof Gtk.SingleSelection ? model.get_selected() : "n/a";
  return `PROVIDER_SELECTION ${label} focus=${focus === null ? "none" : focus.constructor.name} focusRow=${focusedProviderIndex(window, popover, list, keys)} listSelected=${listSelected} comboSelected=${combo.selected} popoverMapped=${popover.get_mapped()}`;
}

/** The X11 window size reported by `xdotool getwindowgeometry --shell`, or undefined if it is absent. */
function x11Size(geometry: string): { height: number; width: number } | undefined {
  const width = /^WIDTH=(?<value>\d+)$/mu.exec(geometry)?.groups?.["value"];
  const height = /^HEIGHT=(?<value>\d+)$/mu.exec(geometry)?.groups?.["value"];
  return width === undefined || height === undefined
    ? undefined
    : { height: Number(height), width: Number(width) };
}

/**
 * Clicks the centre of the target's visible title with real X11 pointer input. The point is computed in the
 * popup's own native surface: the title's bounds relative to the popover, minus the surface transform (GTK
 * defines it as widget = surface + transform). It is then checked against the XID's X11 window geometry.
 */
async function clickProviderWithMouse(
  popover: Gtk.Popover,
  title: Gtk.Label,
  locale: string,
): Promise<void> {
  const native = popover.get_native();
  const surface = native?.get_surface();
  assert(
    native !== null && surface !== null && surface !== undefined,
    "Mapped provider popup has no native surface",
  );
  assert(surface instanceof GdkX11.X11Surface, "Provider popup surface is not an X11 surface");
  const xid = surface.get_xid();
  const [ok, rect] = title.compute_bounds(popover);
  assert(ok, "Target provider title has no bounds inside the popup");
  const [transformX, transformY] = native.get_surface_transform();
  const pointX = rect.get_x() + rect.get_width() / 2 - transformX;
  const pointY = rect.get_y() + rect.get_height() / 2 - transformY;
  const x = Math.round(pointX);
  const y = Math.round(pointY);
  const geometry = await xdotool("getwindowgeometry", "--shell", String(xid));
  const size = x11Size(geometry);
  const geometryLine = geometry.trim().replaceAll("\n", " ");
  print(
    `PROVIDER_CLICK ${locale} xid=${xid} surface=${surface.get_width()}x${surface.get_height()} transform=${transformX},${transformY} title=${rect.get_x()},${rect.get_y()} ${rect.get_width()}x${rect.get_height()} click=${x},${y} x11=${geometryLine}`,
  );
  assert(size !== undefined, `X11 geometry for popup ${xid} is unreadable: ${geometry}`);
  assert(
    x >= 0 && y >= 0 && x < size.width && y < size.height,
    `Click ${x},${y} lies outside the ${size.width}x${size.height} popup X window`,
  );
  await xdotool("mousemove", "--window", String(xid), String(x), String(y), "click", "1");
}

/**
 * Fresh opening with no scroll and no focus helper: ordinary Down presses move GTK's keyboard focus, then a
 * real Return chooses the focused row. Selection must follow that focus; nothing forces combo.selected.
 * Returns the index of the row that was chosen.
 */
async function chooseWithKeyboardFromFreshOpen(
  combo: Adw.ComboRow,
  popover: Gtk.Popover,
  list: Gtk.ListView,
  window: Gtk.Window,
  keys: readonly string[],
  translate: Translate,
): Promise<number> {
  print(selectionState("keyboard-open", window, combo, list, popover, keys));
  let focused = focusedProviderIndex(window, popover, list, keys);
  for (
    let step = 0;
    step < keys.length * 2 && (focused === -1 || focused === combo.selected);
    step += 1
  ) {
    // Each press waits for GTK to move focus before the next, so the loop is inherently sequential.
    // oxlint-disable-next-line eslint/no-await-in-loop
    await xdotool("key", "Down");
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle();
    focused = focusedProviderIndex(window, popover, list, keys);
    print(selectionState(`keyboard-down-${step}`, window, combo, list, popover, keys));
  }
  assert(
    focused !== -1 && focused !== combo.selected,
    `Keyboard focus did not reach a different provider row: ${selectionState("focus-failed", window, combo, list, popover, keys)}`,
  );
  const key = keys[focused];
  assert(key !== undefined, `Focused provider index ${focused} has no key`);
  const { apiName } = getProvider(key);
  const focusedTitle = shownTitle(popover, list, apiName, true);
  assert(
    focusedTitle !== undefined,
    `${apiName} row is not mapped inside the viewport after focus moved`,
  );
  assertRowText(popover, key, focusedTitle, translate);
  await xdotool("key", "Return");
  await waitFor(
    () => combo.selected === focused,
    `Keyboard Return did not choose the focused ${apiName}: ${selectionState("return-failed", window, combo, list, popover, keys)}`,
  );
  print(selectionState("keyboard-after", window, combo, list, popover, keys));
  return focused;
}

/** Asserts the saved first indicator uses the given provider key and never stores the provider default. */
function assertSavedProvider(settings: Gio.Settings, key: string): void {
  const [raw] = settings.get_strv("indicators");
  assert(raw !== undefined, "Provider choice removed the indicator");
  const saved = parseIndicator(raw);
  assert(saved.api === key, `Saved provider is ${saved.api}, not ${key}`);
  assert(saved.update_interval === undefined, "Provider choice stored the provider default");
  assert(!raw.includes("update_interval"), "Provider default appears in the saved JSON");
}

/**
 * Gives the fixture window real X11 keyboard focus, as the inline-input fixture does, so the popup's
 * Return press reaches it. Called once before the popup opens; the open popup is never refocused.
 */
async function focusFixtureWindow(window: Gtk.Window): Promise<void> {
  const search = await xdotool("search", "--onlyvisible", "--name", FIXTURE_WINDOW_TITLE);
  const ids = search
    .trim()
    .split(/\s+/u)
    .filter((id) => /^\d+$/u.test(id));
  assert(ids.length === 1, `Expected one visible provider fixture window, found ${ids.length}`);
  const [id] = ids;
  assert(id !== undefined, "Provider fixture window ID is missing");
  await xdotool("windowfocus", "--sync", id);
  await waitFor(
    () => window.is_active && window.get_focus() !== null,
    "Provider fixture window did not gain X11 keyboard focus",
  );
}

/** Separate acceptance: native keyboard navigation from a fresh opening, with no scroll or focus helpers. */
async function checkKeyboardProviderChoice(
  combo: Adw.ComboRow,
  popover: Gtk.Popover,
  list: Gtk.ListView,
  window: Gtk.Window,
  settings: Gio.Settings,
  keys: readonly string[],
  translate: Translate,
  writes: () => number,
): Promise<void> {
  const keyboardBaseline = writes();
  // The pointer click may have moved X focus; refocus only while the popup is closed, before reopening it.
  await focusFixtureWindow(window);
  combo.activate();
  await waitFor(() => popover.get_mapped(), "Provider popup did not reopen for keyboard choice");
  const chosen = await chooseWithKeyboardFromFreshOpen(
    combo,
    popover,
    list,
    window,
    keys,
    translate,
  );
  await waitFor(
    () => !popover.get_mapped(),
    "Provider popup stayed open after the keyboard choice",
  );
  await pause(COMMIT_QUIET_MS);
  const chosenKey = keys[chosen];
  assert(chosenKey !== undefined, `Keyboard choice index ${chosen} has no provider key`);
  assertSavedProvider(settings, chosenKey);
  assert(
    writes() - keyboardBaseline === 1,
    `Keyboard provider choice wrote ${writes() - keyboardBaseline} times, not once`,
  );
}

async function checkProviderPopup(
  combo: Adw.ComboRow,
  content: Gtk.Widget,
  settings: Gio.Settings,
  translate: Translate,
  writes: () => number,
  window: Gtk.Window,
  locale: string,
): Promise<void> {
  const keys = providerKeys();
  const baseline = writes();
  await focusFixtureWindow(window);
  combo.activate();
  const popover = providerPopover(combo);
  await waitFor(() => popover.get_mapped(), "Provider popup did not open from the actual row");
  const list = find(
    popover,
    (widget): widget is Gtk.ListView => widget instanceof Gtk.ListView,
    "provider list",
  );
  await waitForSettledSizes(
    [popover, list, content],
    "Provider popup, list or preferences content never received a nonzero allocation",
  );
  logPopupGeometry(locale, combo, popover, list, content, window);
  checkPopupLabels(popover, list, keys, translate);
  const popupWidth = popover.get_width();
  const contentWidth = content.get_width();
  assert(
    popupWidth > 0 && popupWidth <= contentWidth,
    `Provider popup is ${popupWidth}px, wider than the ${contentWidth}px preferences content`,
  );
  assert(
    list.get_width() > 0 && list.get_width() <= popupWidth,
    `Provider list is ${list.get_width()}px in a ${popupWidth}px popup`,
  );
  // Closing without choosing leaves the saved document untouched.
  popover.popdown();
  await waitFor(() => !popover.get_mapped(), "Provider popup did not close without a choice");
  assert(writes() === baseline, "Opening and closing the provider popup wrote settings");
  combo.activate();
  await waitFor(() => popover.get_mapped(), "Provider popup did not reopen");
  // Primary acceptance: a genuine pointer click on the visible target row, after it is scrolled into view.
  const target = keys.indexOf(TARGET_PROVIDER);
  assert(target !== combo.selected, "Target provider is already selected");
  const { apiName } = getProvider(TARGET_PROVIDER);
  const title = await scrollToTarget(popover, list, keys, translate);
  print(selectionState("mouse-before", window, combo, list, popover, keys));
  await clickProviderWithMouse(popover, title, locale);
  await waitFor(() => !popover.get_mapped(), "Provider popup stayed open after the mouse click");
  await waitFor(
    () => combo.selected === target,
    `Mouse click did not choose ${apiName}: ${selectionState("mouse-failed", window, combo, list, popover, keys)}`,
  );
  print(selectionState("mouse-after", window, combo, list, popover, keys));
  await pause(COMMIT_QUIET_MS);
  assertSavedProvider(settings, TARGET_PROVIDER);
  assert(writes() - baseline === 1, `Provider choice wrote ${writes() - baseline - 1} extra times`);
  await checkKeyboardProviderChoice(
    combo,
    popover,
    list,
    window,
    settings,
    keys,
    translate,
    writes,
  );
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

/**
 * The internal action row that carries the Format help title. Keyboard and pointer activation of the
 * disclosure go through this row (GtkListBox row-activated), so it is the widget the tests drive.
 */
function formatHelpHeader(help: Adw.ExpanderRow): Adw.ActionRow {
  return find(
    help,
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow && widget.title === help.title,
    "Format help header row",
  );
}

/** True when the focus is the widget itself or lies inside it (GTK: `focus.is_ancestor(widget)`). */
function isWithin(focus: Gtk.Widget | null, widget: Gtk.Widget): boolean {
  return focus !== null && (focus === widget || focus.is_ancestor(widget));
}

/** Ancestry from the widget up to the window, e.g. "GtkText < AdwEntryRow < GtkListBox < ...". */
function ancestry(widget: Gtk.Widget | null): string {
  const chain: string[] = [];
  for (let node = widget; node !== null; node = node.get_parent()) {
    chain.push(`${node.constructor.name}#${node.get_name()}`);
  }
  return chain.join(" < ") || "none";
}

/** One-line focus state of the Format help header, logged after each real input. */
function formatHelpState(
  label: string,
  window: Gtk.Window,
  help: Adw.ExpanderRow,
  header: Adw.ActionRow,
): string {
  const focus = window.get_focus();
  return `PROVIDER_FORMAT_HELP ${label} focus=${focus === null ? "none" : focus.constructor.name} ancestry=${ancestry(focus)} headerMapped=${header.get_mapped()} headerFocused=${isWithin(focus, header)} expanded=${help.expanded}`;
}

/**
 * Real X11 keyboard path: focuses the Format field, Tabs with xdotool until the mapped Format help header
 * has focus, then presses Return to expand and a second Return to collapse. GtkListBox activates a row
 * with Return (row-activated), so no extra key binding is assumed; focus and state are checked after each press.
 */
async function checkFormatHelpKeyboard(
  help: Adw.ExpanderRow,
  formatEntry: Adw.EntryRow,
  window: Gtk.Window,
): Promise<void> {
  help.expanded = false;
  await waitFor(() => !help.expanded, "Format help did not collapse");
  // The provider popup is closed here, so the fixture window may take X11 focus again.
  await focusFixtureWindow(window);
  formatEntry.grab_focus();
  await waitFor(
    () => isWithin(window.get_focus(), formatEntry),
    "Format field did not take keyboard focus",
  );
  const header = formatHelpHeader(help);
  for (
    let step = 0;
    step < FORMAT_HELP_TAB_LIMIT && !isWithin(window.get_focus(), header);
    step += 1
  ) {
    // Each Tab waits for GTK to move focus before the next, so the loop is inherently sequential.
    // oxlint-disable-next-line eslint/no-await-in-loop
    await xdotool("key", "Tab");
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle();
    print(formatHelpState(`tab-${step}`, window, help, header));
  }
  assert(
    header.get_mapped() && isWithin(window.get_focus(), header),
    `Real Tab never focused the mapped Format help header: ${formatHelpState("tab-failed", window, help, header)}`,
  );
  await xdotool("key", "Return");
  await waitFor(
    () => help.expanded,
    `Real Return did not expand Format help: ${formatHelpState("return-failed", window, help, header)}`,
  );
  await settle();
  print(formatHelpState("return-expanded", window, help, header));
  assert(
    isWithin(window.get_focus(), header),
    `Format help header lost focus after Return: ${formatHelpState("return-focus", window, help, header)}`,
  );
  await xdotool("key", "Return");
  await waitFor(
    () => !help.expanded,
    `Second real Return did not collapse Format help: ${formatHelpState("return-collapse-failed", window, help, header)}`,
  );
  await settle();
  print(formatHelpState("return-collapsed", window, help, header));
  assert(
    isWithin(window.get_focus(), header),
    `Format help header lost focus after collapsing Return: ${formatHelpState("return-collapse-focus", window, help, header)}`,
  );
}

/** The nearest scrolled ancestor of a widget: the preferences page's own scroller for the header. */
function ancestorScroller(widget: Gtk.Widget): Gtk.ScrolledWindow {
  for (let node = widget.get_parent(); node !== null; node = node.get_parent()) {
    if (node instanceof Gtk.ScrolledWindow) {
      return node;
    }
  }
  throw new Error(`No scrolled ancestor for ${widget.constructor.name}`);
}

interface Rect {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

function rectOf(widget: Gtk.Widget, relativeTo: Gtk.Widget): Rect | null {
  const [ok, bounds] = widget.compute_bounds(relativeTo);
  return ok
    ? {
        height: bounds.get_height(),
        width: bounds.get_width(),
        x: bounds.get_x(),
        y: bounds.get_y(),
      }
    : null;
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Polls until the widget is mapped and its bounds are unchanged across two polls (reveal/scroll settled). */
async function settledRect(
  widget: Gtk.Widget,
  relativeTo: Gtk.Widget,
  label: string,
): Promise<Rect> {
  let previous: Rect | null = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const rect = rectOf(widget, relativeTo);
    if (rect !== null && widget.get_mapped() && previous !== null && sameRect(rect, previous)) {
      return rect;
    }
    previous = rect;
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle();
  }
  throw new Error(`${label} bounds never settled`);
}

/** Pause before a click so GTK cannot pair it with the previous click as a double click. */
function doubleClickPauseMs(): number {
  const queried = Gtk.Settings.get_default()?.gtk_double_click_time ?? 0;
  return Math.max(DOUBLE_CLICK_MIN_PAUSE_MS, queried + DOUBLE_CLICK_MARGIN_MS);
}

/**
 * Recomputes the Format help header after reveal/scroll settle, scrolls its page so the header is inside the
 * visible scroller and window, then clicks its centre with xdotool. Every click repeats this.
 */
async function clickFormatHelpHeader(
  label: string,
  header: Adw.ActionRow,
  scroller: Gtk.ScrolledWindow,
  window: Gtk.Window,
  xid: number,
  transform: readonly [number, number],
  locale: string,
): Promise<void> {
  const before = await settledRect(header, scroller, `${label} header in scroller`);
  if (before.y < 0 || before.y + before.height > scroller.get_height()) {
    const adjustment = scroller.get_vadjustment();
    const maximum = Math.max(
      adjustment.get_lower(),
      adjustment.get_upper() - adjustment.get_page_size(),
    );
    const target = adjustment.get_value() + before.y - CAPTURE_TOP_MARGIN_PX;
    adjustment.set_value(Math.max(adjustment.get_lower(), Math.min(target, maximum)));
  }
  const inScroller = await settledRect(header, scroller, `${label} header after scroll`);
  const inWindow = await settledRect(header, window, `${label} header in window`);
  const [transformX, transformY] = transform;
  const centreX = inWindow.x + inWindow.width / 2;
  const pointY = inWindow.y + inWindow.height / 2;
  const x = Math.round(centreX - transformX);
  const y = Math.round(pointY - transformY);
  const geometry = await xdotool("getwindowgeometry", "--shell", String(xid));
  const size = x11Size(geometry);
  print(
    `PROVIDER_HELP_CLICK ${locale} ${label} xid=${xid} window=${window.get_width()}x${window.get_height()} scroller=${scroller.get_width()}x${scroller.get_height()} headerInScroller=${inScroller.x},${inScroller.y} ${inScroller.width}x${inScroller.height} headerInWindow=${inWindow.x},${inWindow.y} ${inWindow.width}x${inWindow.height} mapped=${header.get_mapped()} centre=${centreX},${pointY} click=${x},${y} x11=${geometry.trim().replaceAll("\n", " ")}`,
  );
  assert(size !== undefined, `X11 geometry for preferences ${xid} is unreadable: ${geometry}`);
  const centreInScroller = inScroller.y + inScroller.height / 2;
  assert(
    centreInScroller >= 0 &&
      centreInScroller <= scroller.get_height() &&
      centreX >= 0 &&
      centreX <= window.get_width() &&
      pointY >= 0 &&
      pointY <= window.get_height(),
    `Format help header centre ${centreX},${pointY} is not visible in the ${label} window`,
  );
  assert(
    x >= 0 && y >= 0 && x < size.width && y < size.height,
    `Format help header click ${x},${y} lies outside the ${size.width}x${size.height} preferences window`,
  );
  await xdotool("mousemove", "--window", String(xid), String(x), String(y), "click", "1");
}

/**
 * Separate real pointer path: each click recomputes the visible header and waits past the double-click
 * interval, through the preferences window's own X11 surface, verifying expand and then collapse.
 */
async function checkFormatHelpMouse(
  help: Adw.ExpanderRow,
  window: Gtk.Window,
  locale: string,
): Promise<void> {
  const header = formatHelpHeader(help);
  const scroller = ancestorScroller(header);
  const native = window.get_native();
  const surface = native?.get_surface();
  assert(
    native !== null && surface !== null && surface !== undefined,
    "Preferences window has no native surface",
  );
  assert(surface instanceof GdkX11.X11Surface, "Preferences surface is not an X11 surface");
  const xid = surface.get_xid();
  const transform = native.get_surface_transform();
  // The popup is closed and the keyboard section has finished, so the fixture window may take X11 focus again.
  await focusFixtureWindow(window);
  await clickFormatHelpHeader("expand", header, scroller, window, xid, transform, locale);
  await waitFor(
    () => help.expanded,
    `Real mouse click did not expand Format help: ${formatHelpState("click-failed", window, help, header)}`,
  );
  await settle();
  print(formatHelpState("mouse-expanded", window, help, header));
  assert(
    isWithin(window.get_focus(), header),
    `Format help header lost focus after a real mouse expand: ${formatHelpState("mouse-expand-focus", window, help, header)}`,
  );
  await pause(doubleClickPauseMs());
  await clickFormatHelpHeader("collapse", header, scroller, window, xid, transform, locale);
  await waitFor(
    () => !help.expanded,
    `Real mouse click did not collapse Format help: ${formatHelpState("click-collapse-failed", window, help, header)}`,
  );
  await settle();
  print(formatHelpState("mouse-collapsed", window, help, header));
  assert(
    isWithin(window.get_focus(), header),
    `Format help header lost focus after a real mouse collapse: ${formatHelpState("mouse-collapse-focus", window, help, header)}`,
  );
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
  const reset = button(first, translate("Reset to provider default"));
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
  const width = texture.get_width();
  const height = texture.get_height();
  assert(
    width > 0 && height > 0 && width <= window.get_width() && height <= window.get_height(),
    `Preferences capture ${width}x${height} is not bounded by the ${window.get_width()}x${window.get_height()} window`,
  );
  // Non-blank pixels are checked on the saved PNG by the Python screenshots step.
  print(
    `PROVIDER_CAPTURE_SIZE ${width}x${height} window=${window.get_width()}x${window.get_height()}`,
  );
  assert(texture.save_to_png(path), `Could not write expanded preferences capture ${path}`);
}

/** Mounts a fresh preferences window with its own controller, as opening the preferences does. */
async function mountWindow(settings: Gio.Settings, translate: Translate): Promise<Mounted> {
  // oxlint-disable-next-line typescript/no-deprecated
  const window = new Adw.PreferencesWindow({ default_height: 700, default_width: 470 });
  window.title = FIXTURE_WINDOW_TITLE;
  const page = new Adw.PreferencesPage({ title: translate("Indicators") });
  // oxlint-disable-next-line typescript/no-deprecated
  window.add(page);
  const controller = new PreferencesController(settings, translate, page);
  window.connect("close-request", () => controller.close());
  window.present();
  await waitFor(() => window.get_mapped(), "Provider fixture window not mapped");
  return { controller, page, window };
}

/** Optional expanded-preferences PNG; only the screenshot run sets the directory. */
function captureIfRequested(window: Gtk.Window, locale: string): void {
  const directory = GLib.getenv("PREFS_EXPANDED_CAPTURE_DIR");
  if (directory !== null && directory !== "") {
    capturePreferences(window, `${directory}/preferences-expanded-${locale}.png`);
  }
}

/** Exercises the first window's popup, Format help, cadence and order; returns the shown provider default. */
async function checkInitialWindow(
  initial: Mounted,
  settings: Gio.Settings,
  translate: Translate,
  locale: string,
  writes: () => number,
): Promise<string> {
  const { page, window } = initial;
  const [first, second] = rows(page);
  assert(first !== undefined && second !== undefined, "Expected two indicator editors");
  first.expanded = true;
  await settle();
  const content = window.get_child();
  assert(content !== null, "Preferences content missing");
  await waitForSettledSizes([window, content], "Preferences window never received a layout");
  const combo = find(
    first,
    (widget): widget is Adw.ComboRow =>
      widget instanceof Adw.ComboRow && widget.title === translate("Provider"),
    "Provider",
  );
  await checkProviderPopup(combo, content, settings, translate, writes, window, locale);
  const formatEntry = find(
    first,
    (widget): widget is Adw.EntryRow =>
      widget instanceof Adw.EntryRow && widget.title === translate("Format"),
    "Format",
  );
  const help = checkFormatHelp(first, translate);
  await checkFormatHelpExpanded(help, content, translate);
  await checkFormatHelpKeyboard(help, formatEntry, window);
  await checkFormatHelpMouse(help, window, locale);
  checkCadenceAndOrder(first, content, translate, locale, window);
  second.expanded = true;
  await settle();
  first.expanded = false;
  await settle();
  const secondUp = button(second, translate("Move up"));
  const secondDown = button(second, translate("Move down"));
  assert(secondUp.sensitive && !secondDown.sensitive, "Last indicator move-down boundary is wrong");
  second.expanded = false;
  first.expanded = true;
  await settle();
  return cadenceAmount(first, translate).text;
}

/**
 * Verifies the reopened window's real default: the saved provider's default interval shown as the exact unit
 * and amount, not merely equal to the first window's text.
 */
function checkReopenedDefault(
  reopenedFirst: Adw.ExpanderRow,
  settings: Gio.Settings,
  translate: Translate,
): void {
  const [raw] = settings.get_strv("indicators");
  assert(raw !== undefined, "Reopened window has no saved indicator");
  const saved = parseIndicator(raw);
  const { interval } = getProvider(saved.api);
  const unit = find(
    reopenedFirst,
    (widget): widget is Gtk.DropDown =>
      widget instanceof Gtk.DropDown && widget.get_name() === "cadence-unit-selector",
    "cadence unit",
  );
  const expectedUnit = chosenCadenceUnit(interval);
  const expectedAmount = convertCadenceAmount(interval, expectedUnit);
  assert(
    unit.selected === expectedUnit,
    `Reopened unit is index ${unit.selected}, not ${expectedUnit} for ${saved.api}`,
  );
  const amount = cadenceAmount(reopenedFirst, translate).text;
  assert(
    expectedAmount !== undefined && amount === expectedAmount && amount !== "",
    `Reopened amount is "${amount}", not the ${saved.api} default ${expectedAmount ?? "none"}`,
  );
}

/**
 * Expands Format help in the reopened window and scrolls its page so the header and first example row are
 * inside the bounded window, for the screenshot. Only the screenshot uses this; the mouse and keyboard paths
 * have already exercised the real disclosure.
 */
async function expandFormatHelpForCapture(
  reopenedFirst: Adw.ExpanderRow,
  window: Gtk.Window,
  translate: Translate,
): Promise<void> {
  const help = checkFormatHelp(reopenedFirst, translate);
  help.expanded = true;
  await waitFor(() => help.expanded, "Reopened Format help did not expand for the capture");
  await settle();
  const header = formatHelpHeader(help);
  const example = find(
    help,
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow && widget.title === translate("Example"),
    "format example",
  );
  const scroller = ancestorScroller(header);
  const adjustment = scroller.get_vadjustment();
  const [ok, rect] = header.compute_bounds(scroller);
  assert(ok && header.get_mapped(), "Reopened Format help header is not mapped for the capture");
  const target = adjustment.get_value() + rect.get_y() - CAPTURE_TOP_MARGIN_PX;
  const maximum = Math.max(
    adjustment.get_lower(),
    adjustment.get_upper() - adjustment.get_page_size(),
  );
  adjustment.set_value(Math.max(adjustment.get_lower(), Math.min(target, maximum)));
  await settle();
  await settle();
  const visible = (widget: Gtk.Widget): boolean => {
    const [inside, bounds] = widget.compute_bounds(window);
    return (
      inside &&
      widget.get_mapped() &&
      bounds.get_y() >= 0 &&
      bounds.get_y() + bounds.get_height() <= window.get_height()
    );
  };
  assert(visible(header), "Format help header is not visible in the captured window");
  assert(visible(example), "Format help example row is not visible in the captured window");
  print(
    `PROVIDER_HELP_CAPTURE expanded=${help.expanded} header=${header.get_mapped()} example=${example.get_mapped()}`,
  );
}

/** Checks a freshly mounted window: the saved provider default is still unstored and displayed correctly. */
async function checkReopened(
  reopened: Mounted,
  settings: Gio.Settings,
  translate: Translate,
  locale: string,
  shownAmount: string,
): Promise<void> {
  const [reopenedFirst] = rows(reopened.page);
  assert(reopenedFirst !== undefined, "Reopened provider editor missing");
  reopenedFirst.expanded = true;
  await settle();
  const reopenedContent = reopened.window.get_child();
  assert(reopenedContent !== null, "Reopened preferences content missing");
  await waitForSettledSizes(
    [reopened.window, reopenedContent],
    "Reopened preferences window never received a layout",
  );
  assert(
    cadenceAmount(reopenedFirst, translate).text === shownAmount,
    "Reopen did not show the provider default",
  );
  checkReopenedDefault(reopenedFirst, settings, translate);
  const [afterReopen] = settings.get_strv("indicators");
  assert(
    afterReopen !== undefined && !afterReopen.includes("update_interval"),
    "Reopen stored the default",
  );
  await expandFormatHelpForCapture(reopenedFirst, reopened.window, translate);
  captureIfRequested(reopened.window, locale);
}

/**
 * Real GTK fixture: opens the provider popup, expands Format help and checks cadence/order geometry,
 * then closes the mapped window and opens a fresh one to prove the provider default is not stored.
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
  let open: Mounted | null = null;
  try {
    const initial = await mountWindow(settings, translate);
    open = initial;
    const shownAmount = await checkInitialWindow(initial, settings, translate, locale, writes);
    // A real window close runs close-request, which flushes and closes the controller.
    initial.window.close();
    assert(!initial.window.get_mapped(), "Preferences window stayed mapped after close");
    open = null;
    const reopened = await mountWindow(settings, translate);
    open = reopened;
    await checkReopened(reopened, settings, translate, locale, shownAmount);
  } finally {
    open?.controller.close();
    settings.disconnect(settingsSignal);
    settings.set_strv("indicators", before);
    open?.window.destroy();
  }
}
