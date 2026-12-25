// oxlint-disable eslint/max-lines
import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { PreferencesController } from "../../src/prefs/controller.js";
import { parseIndicator } from "../../src/settings.js";
import { getProvider, Providers } from "../../src/providers/index.js";
import { assert } from "./assert.js";
import {
  checkBaseConditionedGtkChoices,
  checkCoinGeckoTargetGtkChoices,
  checkCatalogRequestLifecycle,
} from "./prefs-catalog-smoke.js";
import { checkEditorCatalogBaseChanges } from "./prefs-editor-catalog-smoke.js";
import { checkOverflowPromotion } from "./prefs-overflow-smoke.js";
import { checkRealInlineInput } from "./prefs-inline-input-smoke.js";
import { checkWindowLifecycle } from "./prefs-lifecycle-smoke.js";
import { checkProviderAndFormatHelp } from "./prefs-provider-help-smoke.js";

/** Longer than the controller's text quiet period, so a debounced write has time to happen. */
const COMMIT_QUIET_MS = 700;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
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
function find<T extends Gtk.Widget>(
  root: Gtk.Widget,
  predicate: (widget: Gtk.Widget) => widget is T,
  description: string,
): T {
  const widget = [...descendants(root)].find((candidate) => predicate(candidate));
  assert(widget !== undefined, `Missing widget: ${description}`);
  return widget;
}
/** Matches text buttons by label and icon-only buttons by their tooltip. */
function button(root: Gtk.Widget, label: string): Gtk.Button {
  return find(
    root,
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && (widget.label === label || widget.tooltip_text === label),
    label,
  );
}
function settle(): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}
async function waitFor(condition: () => boolean, message: string | (() => string)): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle();
  }
  assert(condition(), typeof message === "string" ? message : message());
}
/** Top-level indicator editors; the nested Format help disclosure is identified by its name. */
function rows(page: Adw.PreferencesPage): Adw.ExpanderRow[] {
  return [...descendants(page)].filter(
    (widget): widget is Adw.ExpanderRow =>
      widget instanceof Adw.ExpanderRow && widget.get_name() !== "format-help",
  );
}
function quote(page: Adw.PreferencesPage): Adw.EntryRow {
  const [first] = rows(page);
  assert(first !== undefined, "No indicator editor");
  first.expanded = true;
  return find(
    first,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
}

function firstSaved(settings: Gio.Settings): string {
  const [raw] = settings.get_strv("indicators");
  assert(raw !== undefined, "Saved indicator missing");
  return raw;
}
function cadence(page: Gtk.Widget): Gtk.Entry {
  return find(
    page,
    (widget): widget is Gtk.Entry =>
      widget instanceof Gtk.Entry && widget.placeholder_text === "Amount",
    "cadence amount entry",
  );
}
/** Unit indices: 0 seconds, 1 minutes, 2 hours, 3 days. */
function cadenceUnit(page: Gtk.Widget): Gtk.DropDown {
  return find(
    page,
    (widget): widget is Gtk.DropDown =>
      widget instanceof Gtk.DropDown && widget.get_name() === "cadence-unit-selector",
    "cadence unit dropdown",
  );
}
function cadenceReset(page: Gtk.Widget): Gtk.Button {
  return button(page, "Reset to provider default");
}
function cadenceRow(page: Gtk.Widget): Adw.ActionRow {
  return find(
    page,
    (widget): widget is Adw.ActionRow =>
      widget instanceof Adw.ActionRow && widget.title === "Update interval",
    "cadence row",
  );
}
function cadenceText(page: Gtk.Widget): string {
  return cadence(page).text;
}
function cadenceInputEnabled(input: Gtk.Entry): boolean {
  return input.get_sensitive() && input.get_editable();
}
function providerKeys(): string[] {
  return Object.keys(Providers).filter(
    (key) => key === "kraken" || (key !== "huobi" && !getProvider(key).retired),
  );
}
function checkProviderMinimum(page: Adw.PreferencesPage): Adw.ComboRow {
  const combo = find(
    page,
    (widget): widget is Adw.ComboRow =>
      widget instanceof Adw.ComboRow && widget.title === "Provider",
    "Provider",
  );
  const keys = providerKeys();
  const coinbaseIndex = keys.indexOf("coinbase");
  assert(
    coinbaseIndex !== -1 && getProvider("coinbase").interval === 60,
    "Coinbase minimum mismatch",
  );
  combo.selected = coinbaseIndex;
  assert((cadenceRow(page).subtitle ?? "").includes("1 min"), "Coinbase visible default mismatch");
  return combo;
}
function assertInvalidGuidance(row: Adw.ActionRow): void {
  const guidance = row.tooltip_text ?? "";
  assert(
    guidance.includes("Enter a whole number") && guidance.includes("5 s–24 h"),
    "Invalid guidance missing the allowed range",
  );
}
async function checkInvalidCadence(
  page: Adw.PreferencesPage,
  input: Gtk.Entry,
  combo: Adw.ComboRow,
  settings: Gio.Settings,
): Promise<void> {
  const row = cadenceRow(page);
  const keys = providerKeys();
  const before = firstSaved(settings);
  cadenceUnit(page).selected = 0;
  for (const invalid of ["4", "86401", "1e2", "", "1.5"]) {
    input.text = invalid;
    assertInvalidGuidance(row);
    combo.selected = keys.indexOf("kraken");
    assertInvalidGuidance(row);
    combo.selected = keys.indexOf("coinbase");
    assertInvalidGuidance(row);
  }
  await pause(COMMIT_QUIET_MS);
  assert(firstSaved(settings) === before, "Invalid cadence was written after the quiet period");
}
async function checkExactRestoration(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
): Promise<void> {
  const samples = [
    { amount: "90", seconds: 90, unit: 0 },
    { amount: "1", seconds: 3600, unit: 2 },
    { amount: "1", seconds: 86_400, unit: 3 },
  ];
  // Each reload recreates the GTK editor, so these checks must remain sequential.
  for (const sample of samples) {
    cadenceUnit(page).selected = sample.unit;
    cadence(page).text = sample.amount;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each save and reload replaces this editor.
    await waitFor(
      () => parseIndicator(firstSaved(settings)).update_interval === sample.seconds,
      `${sample.seconds}s cadence was not saved after the quiet period`,
    );
    button(page, "Discard and reload").emit("clicked");
    const [sampleRow] = rows(page);
    assert(sampleRow !== undefined, "Reloaded cadence sample editor is missing");
    sampleRow.expanded = true;
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle();
    assert(cadence(page).text === sample.amount, `${sample.seconds}s amount was rounded`);
    assert(
      cadenceUnit(page).selected === sample.unit,
      `${sample.seconds}s chose the wrong exact unit`,
    );
  }
}
async function checkCadenceFocus(page: Gtk.Widget, input: Gtk.Entry): Promise<void> {
  const window = input.get_root();
  const focusedInput = (): Gtk.Widget | undefined =>
    [...descendants(input)].find(
      (widget) =>
        (widget === input || widget instanceof Gtk.Text) &&
        widget.has_focus &&
        window?.get_focus() === widget,
    );
  await waitFor(
    () => focusedInput() !== undefined,
    () =>
      `Cadence entry subtree lacks focus: windowActive=${window instanceof Gtk.Window && window.is_active}, windowMapped=${window?.get_mapped() ?? false}, inputFocus=${window?.get_focus()?.get_name() ?? "none"}, inputMapped=${input.get_mapped()}, entryHasFocus=${input.has_focus}, row=${cadenceRow(page).title}/${cadenceRow(page).subtitle}`,
  );
}
async function checkCadenceConversion(
  page: Gtk.Widget,
  input: Gtk.Entry,
  settings: Gio.Settings,
): Promise<void> {
  cadenceUnit(page).selected = 0;
  input.text = "90";
  await waitFor(
    () => parseIndicator(firstSaved(settings)).update_interval === 90,
    "Valid 90-second cadence was not saved after the quiet period",
  );
  const savedNinety = firstSaved(settings);
  // An inexact unit change clears the amount; the empty value is invalid and must not be written.
  cadenceUnit(page).selected = 1;
  assert(cadenceText(page) === "", "Inexact unit change was rounded or reinterpreted");
  await pause(COMMIT_QUIET_MS);
  assert(firstSaved(settings) === savedNinety, "Invalid unit conversion changed saved settings");
  input.text = "2";
  await waitFor(
    () => parseIndicator(firstSaved(settings)).update_interval === 120,
    "Valid 2-minute cadence was not saved after the quiet period",
  );
  cadenceUnit(page).selected = 0;
  assert(cadenceText(page) === "120", "120 seconds did not convert exactly to seconds");
  cadenceUnit(page).selected = 1;
  assert(cadenceText(page) === "2", "120 seconds did not convert exactly to minutes");
}
function checkCadenceGuidance(row: Adw.ActionRow): void {
  const tooltip = row.tooltip_text ?? "";
  const subtitle = row.subtitle ?? "";
  assert(
    tooltip.includes("10 s") &&
      tooltip.includes("Row request after provider minimum") &&
      subtitle.includes("Default") &&
      !subtitle.includes("Effective ≥") &&
      !subtitle.includes("Minimum"),
    "Kraken interval guidance has incorrect cadence semantics",
  );
}

async function checkCadence(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  const [first] = rows(page);
  assert(first !== undefined, "Cadence editor is missing");
  first.expanded = true;
  await settle();
  const input = cadence(page);
  // The provider default is shown in the controls without being stored.
  assert(cadenceInputEnabled(input), "Default cadence amount should be editable");
  assert(cadenceText(page) === "10" && cadenceUnit(page).selected === 0, "Default not displayed");
  assert(!cadenceReset(page).sensitive, "Default offered a reset without an override");
  assert(firstSaved(settings) === initial, "Opening the cadence editor stored the default");
  const combo = checkProviderMinimum(page);
  assert(
    cadenceText(page) === "1" && cadenceUnit(page).selected === 1,
    "Coinbase default amount was not displayed in minutes",
  );
  // Switching provider saves the provider change, but the default itself is still not stored.
  assert(
    parseIndicator(firstSaved(settings)).update_interval === undefined,
    "Provider switch stored the default as an override",
  );
  combo.selected = providerKeys().indexOf("kraken");
  assert(
    (cadenceRow(page).subtitle ?? "").includes("10 s") && cadenceText(page) === "10",
    "Default did not follow provider switch",
  );
  input.grab_focus();
  await checkCadenceFocus(page, input);
  checkCadenceGuidance(cadenceRow(page));
  await checkInvalidCadence(page, input, combo, settings);
  assert(cadenceInputEnabled(input), "Custom cadence amount should remain editable");
  await checkCadenceConversion(page, input, settings);
  combo.selected = providerKeys().indexOf("kraken");
  combo.selected = providerKeys().indexOf("coinbase");
  assert(
    cadenceText(page) === "2" && cadenceUnit(page).selected === 1,
    "Custom cadence changed with provider",
  );
  await waitFor(
    () => parseIndicator(firstSaved(settings)).update_interval === 120,
    "Numeric interval not saved",
  );
  button(page, "Discard and reload").emit("clicked");
  const [reloaded] = rows(page);
  assert(reloaded !== undefined, "Reloaded cadence editor is missing");
  reloaded.expanded = true;
  await settle();
  assert(cadence(page).text === "2", "Saved cadence was not restored on reopen");
  assert(cadenceUnit(page).selected === 1, "Saved cadence unit was not restored");
  await checkExactRestoration(page, settings);
  // Reset is a discrete change: it removes the optional interval and shows the provider default.
  cadenceReset(page).emit("clicked");
  assert(
    parseIndicator(firstSaved(settings)).update_interval === undefined,
    "Reset did not remove optional interval",
  );
  assert(
    cadenceText(page) === "1" && cadenceUnit(page).selected === 1 && !cadenceReset(page).sensitive,
    "Reset did not display the provider default",
  );
  settings.set_strv("indicators", [initial]);
  button(page, "Discard and reload").emit("clicked");
}
async function checkEditing(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  assert(rows(page).length === 2, "Malformed saved row not preserved");
  const editor = quote(page);
  editor.text = "GEL";
  assert(firstSaved(settings) === initial, "Text was written before the quiet period");
  await waitFor(
    () => parseIndicator(firstSaved(settings)).quote === "GEL",
    "Valid edit was not saved after the quiet period",
  );
  assert(quote(page) === editor, "Valid edit replaced the active editor");
  assert(settings.get_strv("indicators")[1] === "invalid JSON", "Invalid row was modified");
  quote(page).text = "USD&bad=1";
  assert(quote(page).has_css_class("error"), "Invalid quote did not show field feedback");
  const lastSaved = JSON.stringify(settings.get_strv("indicators"));
  await pause(COMMIT_QUIET_MS);
  assert(
    JSON.stringify(settings.get_strv("indicators")) === lastSaved,
    "Invalid edit was saved after the quiet period",
  );
  // An invalid draft is never offered a reload; the user corrects the text and the saved value holds.
  assert(!button(page, "Discard and reload").visible, "Invalid edit offered a reload");
  quote(page).text = "GEL";
  assert(quote(page).text === "GEL", "Correction was not shown");
  assert(
    parseIndicator(firstSaved(settings)).quote === "GEL",
    "Correction changed the saved valid value",
  );
  // A pending edit must survive an external change untouched; nothing is written afterwards.
  quote(page).text = "EUR";
  settings.set_strv("indicators", [initial]);
  assert(firstSaved(settings) === initial, "External change was overwritten");
  await pause(COMMIT_QUIET_MS);
  assert(
    JSON.stringify(settings.get_strv("indicators")) === JSON.stringify([initial]),
    "Pending edit was written after an external change",
  );
  assert(quote(page).text === "EUR", "Conflict discarded the pending edit before reload");
  assert(button(page, "Discard and reload").visible, "External conflict did not offer reload");
  button(page, "Discard and reload").emit("clicked");
  assert(
    quote(page).text === parseIndicator(initial).quote,
    "Explicit reload did not restore the external value",
  );
}
function checkReorder(page: Adw.PreferencesPage, settings: Gio.Settings): void {
  const add = find(
    page,
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && widget.icon_name === "list-add-symbolic",
    "Add",
  );
  add.emit("clicked");
  const [first, second] = rows(page);
  assert(first !== undefined && second !== undefined && rows(page).length === 2, "Add row failed");
  assert(second.expanded, "New indicator editor did not open");
  const originalTitle = first.title;
  const addedTitle = second.title;
  assert(originalTitle !== addedTitle, "Reorder fixture must use distinct indicators");
  second.expanded = true;
  button(second, "Move up").emit("clicked");
  const [moved, original] = rows(page);
  assert(moved !== undefined && original !== undefined, "Reordered rows missing");
  assert(moved.title === addedTitle && original.title === originalTitle, "Reorder failed");
  assert(moved.expanded, "Reordering collapsed the active editor");
  moved.expanded = true;
  button(moved, "Remove").emit("clicked");
  assert(rows(page).length === 1, "Remove failed");
  assert(settings.get_strv("indicators").length === 1, "Removal was not saved immediately");
  assert(parseIndicator(firstSaved(settings)).base === "BTC", "Reorder/remove failed");
}
function openEditorPage(settings: Gio.Settings): {
  controller: PreferencesController;
  page: Adw.PreferencesPage;
} {
  const page = new Adw.PreferencesPage({ title: "Close fixture" });
  return { controller: new PreferencesController(settings, (text) => text, page), page };
}

/** Closing flushes a valid pending edit before it is destroyed; reopening shows the stored value. */
function checkCloseFlushAndReopen(settings: Gio.Settings, initial: string): void {
  const first = openEditorPage(settings);
  quote(first.page).text = "CHF";
  assert(firstSaved(settings) === initial, "Close fixture wrote before the quiet period");
  first.controller.close();
  assert(
    parseIndicator(firstSaved(settings)).quote === "CHF",
    "Close did not flush the valid edit",
  );
  const reopened = openEditorPage(settings);
  assert(quote(reopened.page).text === "CHF", "Reopened preferences did not show the flushed edit");
  reopened.controller.close();
  settings.set_strv("indicators", [initial, "invalid JSON"]);
}

/** Owner configuration: two Coinbase rows on separate base URLs, both starting from the provider default. */
const OWNER_BTC = JSON.stringify({
  api: "coinbase",
  base: "BTC",
  format: "{b}/{q} {v}",
  quote: "USD",
});
const OWNER_USD = JSON.stringify({
  api: "coinbase",
  base: "USD",
  format: "{b}/{q} {v}",
  quote: "GEL",
});

function savedInterval(settings: Gio.Settings, index: number): number | undefined {
  const raw = settings.get_strv("indicators")[index];
  assert(raw !== undefined, `Saved indicator ${index} missing`);
  return parseIndicator(raw).update_interval;
}

function coinbaseRows(page: Adw.PreferencesPage): [Adw.ExpanderRow, Adw.ExpanderRow] {
  const [first, second, ...rest] = rows(page);
  assert(
    first !== undefined && second !== undefined && rest.length === 0,
    "Owner Coinbase rows missing",
  );
  return [first, second];
}

/**
 * Exports the exact GSettings rows after both owner edits, before any reset. The Shell test and the
 * scheduler replay this artifact instead of regenerating the rows.
 */
function exportOwnerRows(settings: Gio.Settings): void {
  const saved = settings.get_strv("indicators");
  const [btcRaw, usdRaw] = saved;
  assert(saved.length === 2 && btcRaw !== undefined && usdRaw !== undefined, "Owner rows missing");
  assert(
    savedInterval(settings, 0) === 3600 && savedInterval(settings, 1) === 21_600,
    "Owner rows were not persisted before export",
  );
  const path = GLib.getenv("MARKET_QUOTES_OWNER_ROWS_FILE");
  assert(path !== null && path !== "", "Owner rows artifact path missing");
  print(`MARKET_QUOTES_OWNER_PREFS_PERSISTED_3600 ${btcRaw}`);
  print(`MARKET_QUOTES_OWNER_PREFS_PERSISTED_21600 ${usdRaw}`);
  assert(
    GLib.file_set_contents(path, JSON.stringify([btcRaw, usdRaw])),
    "Owner rows artifact was not written",
  );
}

/** Unit first, then amount: an inexact unit change clears the amount, so the amount must come last. */
async function enterCadence(row: Adw.ExpanderRow, amount: string, unit: number): Promise<void> {
  row.expanded = true;
  await settle();
  cadenceUnit(row).selected = unit;
  cadence(row).text = amount;
}

/**
 * Two Coinbase rows edited through the real amount/unit controls. Each row's GSettings value must
 * change alone, the saved values must survive close and reopen, and resetting BTC must not touch USD.
 */
async function checkOwnerCoinbaseCadence(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  settings.set_strv("indicators", [OWNER_BTC, OWNER_USD]);
  button(page, "Discard and reload").emit("clicked");
  await settle();
  const [btc] = coinbaseRows(page);
  await enterCadence(btc, "1", 2);
  await waitFor(() => savedInterval(settings, 0) === 3600, "BTC/USD 1 h was not saved");
  assert(savedInterval(settings, 1) === undefined, "BTC/USD edit changed USD/GEL");
  const [, usd] = coinbaseRows(page);
  await enterCadence(usd, "6", 2);
  await waitFor(() => savedInterval(settings, 1) === 21_600, "USD/GEL 6 h was not saved");
  assert(savedInterval(settings, 0) === 3600, "USD/GEL edit changed BTC/USD");
  exportOwnerRows(settings);

  const reopened = openEditorPage(settings);
  const [reBtc, reUsd] = coinbaseRows(reopened.page);
  reBtc.expanded = true;
  reUsd.expanded = true;
  await settle();
  assert(
    cadence(reBtc).text === "1" && cadenceUnit(reBtc).selected === 2,
    "Reopened BTC/USD did not show 1 h",
  );
  assert(
    cadence(reUsd).text === "6" && cadenceUnit(reUsd).selected === 2,
    "Reopened USD/GEL did not show 6 h",
  );
  reopened.controller.close();

  await enterCadence(btc, "2", 2);
  await waitFor(() => savedInterval(settings, 0) === 7200, "BTC/USD 2 h was not saved");
  assert(savedInterval(settings, 1) === 21_600, "BTC/USD edit changed USD/GEL");
  cadenceReset(btc).emit("clicked");
  assert(savedInterval(settings, 0) === undefined, "BTC/USD reset kept the override");
  assert(
    cadenceText(btc) === "1" && cadenceUnit(btc).selected === 1,
    "BTC/USD reset did not show the provider default",
  );
  assert(savedInterval(settings, 1) === 21_600, "BTC/USD reset changed USD/GEL");
  assert(
    cadenceText(usd) === "6" && cadenceUnit(usd).selected === 2,
    "USD/GEL display changed after BTC/USD reset",
  );
  settings.set_strv("indicators", [initial]);
  button(page, "Discard and reload").emit("clicked");
  await settle();
}

async function main(): Promise<void> {
  Adw.init();
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  const initial = JSON.stringify({ api: "kraken", base: "BTC", format: "{q} {v}", quote: "USD" });
  settings.set_boolean("first-run", false);
  settings.set_strv("indicators", [initial, "invalid JSON"]);
  // oxlint-disable-next-line typescript/no-deprecated
  const window = new Adw.PreferencesWindow({ default_height: 700, default_width: 470 });
  window.title = "Market Quotes Prefs Fixture";
  const page = new Adw.PreferencesPage({ title: "Indicators" });
  const controller = new PreferencesController(settings, (text) => text, page);
  // oxlint-disable-next-line typescript/no-deprecated
  window.add(page);
  window.connect("close-request", () => controller.close());
  window.present();
  try {
    await settle();
    assert(window.get_mapped(), "Preferences not mapped");
    const [first] = rows(page);
    assert(first !== undefined, "Missing initial editor");
    first.expanded = true;
    await settle();
    await checkRealInlineInput(window, page);
    await checkCatalogRequestLifecycle();
    checkBaseConditionedGtkChoices();
    checkCoinGeckoTargetGtkChoices();
    await checkEditorCatalogBaseChanges(page, settings, initial);
    await checkEditing(page, settings, initial);
    await checkCadence(page, settings, initial);
    await checkOwnerCoinbaseCadence(page, settings, initial);
    checkReorder(page, settings);
    await checkOverflowPromotion(page, settings, initial);
    checkCloseFlushAndReopen(settings, initial);
    await checkWindowLifecycle(settings);
    await checkProviderAndFormatHelp(settings, (text) => text, "en");
    print("PREFS_CADENCE_OK");
    print("MARKET_QUOTES_PREFS_SMOKE_OK");
  } finally {
    window.destroy();
  }
}
await main();
