// oxlint-disable eslint/max-lines
import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { PreferencesController } from "../../src/prefs/controller.js";
import { MAX_ACTIVE_INDICATORS, parseIndicator } from "../../src/settings.js";
import { getProvider, Providers } from "../../src/providers/index.js";
import { assert } from "./assert.js";
import {
  checkBaseConditionedGtkChoices,
  checkCoinGeckoTargetGtkChoices,
  checkCatalogRequestLifecycle,
} from "./prefs-catalog-smoke.js";
import { checkEditorCatalogBaseChanges } from "./prefs-editor-catalog-smoke.js";
import { checkExplicitOverflowRemoval } from "./prefs-overflow-smoke.js";
import { checkRealInlineInput } from "./prefs-inline-input-smoke.js";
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
function button(root: Gtk.Widget, label: string): Gtk.Button {
  return find(
    root,
    (widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === label,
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
async function waitFor(condition: () => boolean, message: () => string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle();
  }
  assert(condition(), message());
}
function rows(page: Adw.PreferencesPage): Adw.ExpanderRow[] {
  return [...descendants(page)].filter((widget) => widget instanceof Adw.ExpanderRow);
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
function cadenceUnit(page: Gtk.Widget): Gtk.DropDown {
  return find(
    page,
    (widget): widget is Gtk.DropDown =>
      widget instanceof Gtk.DropDown && widget.get_model()?.get_n_items() === 5,
    "cadence unit dropdown",
  );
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
function checkInvalidCadence(
  page: Adw.PreferencesPage,
  input: Gtk.Entry,
  combo: Adw.ComboRow,
): void {
  const row = cadenceRow(page);
  const keys = providerKeys();
  cadenceUnit(page).selected = 1;
  for (const invalid of ["4", "86401", "1e2", "", "1.5"]) {
    input.text = invalid;
    assert(!button(page, "Apply").sensitive, `Invalid interval ${invalid} enabled Apply`);
    assertInvalidGuidance(row);
    combo.selected = keys.indexOf("kraken");
    assertInvalidGuidance(row);
    combo.selected = keys.indexOf("coinbase");
    assertInvalidGuidance(row);
  }
}
async function checkExactRestoration(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
): Promise<void> {
  const samples = [
    { amount: "90", seconds: 90, unit: 1 },
    { amount: "1", seconds: 3600, unit: 3 },
    { amount: "1", seconds: 86_400, unit: 4 },
  ];
  // Each reload recreates the GTK editor, so these checks must remain sequential.
  for (const sample of samples) {
    cadenceUnit(page).selected = sample.unit;
    cadence(page).text = sample.amount;
    assert(button(page, "Apply").sensitive, `${sample.seconds}s cadence was invalid`);
    button(page, "Apply").emit("clicked");
    // oxlint-disable-next-line eslint/no-await-in-loop -- each Apply and reload replaces this editor.
    await settle();
    assert(
      parseIndicator(firstSaved(settings)).update_interval === sample.seconds,
      `${sample.seconds}s cadence was not applied`,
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
function checkCadenceConversion(
  page: Gtk.Widget,
  input: Gtk.Entry,
  settings: Gio.Settings,
  storedBefore: string,
): void {
  cadenceUnit(page).selected = 1;
  input.text = "90";
  assert(button(page, "Apply").sensitive, "Valid 90-second cadence did not enable Apply");
  cadenceUnit(page).selected = 2;
  assert(cadenceText(page) === "", "Inexact unit change was rounded or reinterpreted");
  assert(!button(page, "Apply").sensitive, "Inexact unit change enabled Apply");
  assert(firstSaved(settings) === storedBefore, "Invalid unit conversion changed saved settings");
  input.text = "2";
  assert(button(page, "Apply").sensitive, "Valid cadence did not enable Apply");
  cadenceUnit(page).selected = 1;
  assert(cadenceText(page) === "120", "120 seconds did not convert exactly to seconds");
  cadenceUnit(page).selected = 2;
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
  assert(!input.sensitive, "Default cadence amount should be disabled");
  assert(cadenceUnit(page).selected === 0, "Default cadence unit should be selected");
  const combo = checkProviderMinimum(page);
  assert(!input.sensitive, "Provider switch enabled the Default amount");
  assert((cadenceRow(page).subtitle ?? "").includes("1 min"), "Provider default did not update");
  combo.selected = providerKeys().indexOf("kraken");
  assert(
    (cadenceRow(page).subtitle ?? "").includes("10 s"),
    "Default did not follow provider switch",
  );
  cadenceUnit(page).selected = 1;
  assert(cadenceInputEnabled(input), "Custom cadence amount should be editable");
  input.grab_focus();
  await checkCadenceFocus(page, input);
  assert(cadenceText(page) === "10", "Choosing custom cadence did not show provider default");
  checkCadenceGuidance(cadenceRow(page));
  const before = firstSaved(settings);
  checkInvalidCadence(page, input, combo);
  assert(firstSaved(settings) === before, "Invalid cadence changed saved settings");
  assert(cadenceInputEnabled(input), "Custom cadence amount should remain editable");
  checkCadenceConversion(page, input, settings, before);
  combo.selected = providerKeys().indexOf("kraken");
  combo.selected = providerKeys().indexOf("coinbase");
  assert(
    cadenceText(page) === "2" && cadenceUnit(page).selected === 2,
    "Custom cadence changed with provider",
  );
  button(page, "Apply").emit("clicked");
  await settle();
  assert(
    parseIndicator(firstSaved(settings)).update_interval === 120,
    "Numeric interval not saved",
  );
  button(page, "Discard and reload").emit("clicked");
  const [reloaded] = rows(page);
  assert(reloaded !== undefined, "Reloaded cadence editor is missing");
  reloaded.expanded = true;
  await settle();
  assert(cadence(page).text === "2", "Saved cadence was not restored on reopen");
  assert(cadenceUnit(page).selected === 2, "Saved cadence unit was not restored");
  await checkExactRestoration(page, settings);
  const currentInput = cadence(page);
  const beforeDefault = parseIndicator(firstSaved(settings)).update_interval;
  cadenceUnit(page).selected = 0;
  assert(!currentInput.sensitive, "Default draft left the amount enabled");
  assert(
    parseIndicator(firstSaved(settings)).update_interval === beforeDefault,
    "Default draft saved early",
  );
  button(page, "Apply").emit("clicked");
  await settle();
  assert(
    parseIndicator(firstSaved(settings)).update_interval === undefined,
    "Default did not remove optional interval",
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
  assert(firstSaved(settings) === initial, "Draft persisted before Apply");
  button(page, "Apply").emit("clicked");
  await settle();
  assert(
    parseIndicator(firstSaved(settings)).quote === "GEL" && quote(page) === editor,
    "Valid edit not retained",
  );
  assert(settings.get_strv("indicators")[1] === "invalid JSON", "Invalid row was modified");
  quote(page).text = "USD&bad=1";
  assert(quote(page).has_css_class("error"), "Invalid quote did not show field feedback");
  assert(!button(page, "Apply").sensitive, "Invalid draft enabled Apply");
  const saved = JSON.stringify(settings.get_strv("indicators"));
  button(page, "Apply").emit("clicked");
  assert(JSON.stringify(settings.get_strv("indicators")) === saved, "Invalid edit saved");
  button(page, "Discard and reload").emit("clicked");
  assert(quote(page).text === "GEL", "Reload failed");
  quote(page).text = "EUR";
  settings.set_strv("indicators", [initial]);
  button(page, "Apply").emit("clicked");
  assert(
    firstSaved(settings) === initial && quote(page).text === "EUR",
    "External change handling failed",
  );
  assert(button(page, "Apply").sensitive, "External change cleared dirty draft state");
  button(page, "Discard and reload").emit("clicked");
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
  button(page, "Apply").emit("clicked");
  assert(settings.get_strv("indicators").length === 1, "Wrong persisted count");
  assert(parseIndicator(firstSaved(settings)).base === "BTC", "Reorder/remove failed");
}
async function checkOverflow(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  const extra = '{"api":"coinbase","base":"ETH","quote":"GEL","format":"{v}","marker":"overflow"}';
  const original = [...Array.from({ length: MAX_ACTIVE_INDICATORS }, () => initial), extra];
  settings.set_strv("indicators", original);
  button(page, "Discard and reload").emit("clicked");
  assert(rows(page).length === MAX_ACTIVE_INDICATORS, "Preferences exceeded the row cap");
  const add = find(
    page,
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && widget.icon_name === "list-add-symbolic",
    "Add",
  );
  assert(!add.sensitive, "Adding indicators bypassed the cap");
  const [first] = rows(page);
  assert(first !== undefined, "Missing first row");
  first.expanded = true;
  button(first, "Remove").emit("clicked");
  assert(settings.get_strv("indicators").length === original.length, "Removed before Apply");
  button(page, "Apply").emit("clicked");
  const saved = settings.get_strv("indicators");
  assert(saved.length === MAX_ACTIVE_INDICATORS, "Unexpected persisted indicator count");
  assert(saved.at(-1) === extra, "Overflow entry was lost or rewritten");
  assert(rows(page).length === MAX_ACTIVE_INDICATORS, "Overflow entry did not become editable");
  assert(!add.sensitive, "Add enabled despite full configuration");
  await checkExplicitOverflowRemoval(page, settings, original, initial);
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
  window.connect("close-request", () => controller.close(window));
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
    checkReorder(page, settings);
    await checkOverflow(page, settings, initial);
    print("PREFS_CADENCE_OK");
    print("MARKET_QUOTES_PREFS_SMOKE_OK");
  } finally {
    window.destroy();
  }
}
await main();
