import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { PreferencesController } from "../../src/prefs/controller.js";
import type { getJSON } from "../../src/http.js";
import { setCatalogFetcherForTests } from "../../src/prefs/provider-catalog.js";
import { MAX_ACTIVE_INDICATORS, parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";
import {
  checkBaseConditionedGtkChoices,
  checkCoinGeckoTargetGtkChoices,
  checkCatalogRequestLifecycle,
} from "./prefs-catalog-smoke.js";
import { checkEditorCatalogBaseChanges } from "./prefs-editor-catalog-smoke.js";
import { checkExplicitOverflowRemoval } from "./prefs-overflow-smoke.js";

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

const catalogFixture: typeof getJSON = () =>
  Promise.resolve({
    error: [],
    result: {
      BTCUSD: {
        altname: "BTCUSD",
        base: "BTC",
        quote: "USD",
        status: "online",
        wsname: "BTC/USD",
      },
      ETHEUR: {
        altname: "ETHEUR",
        base: "ETH",
        quote: "EUR",
        status: "online",
        wsname: "ETH/EUR",
      },
    },
  });

function selected(dropdown: Gtk.DropDown): number {
  return dropdown.selected;
}

function entryText(entry: Adw.EntryRow): string {
  return entry.text;
}

function checkSelectorContract(
  baseDrop: Gtk.DropDown,
  quoteDrop: Gtk.DropDown,
  baseEntry: Adw.EntryRow,
  quoteEntry: Adw.EntryRow,
): void {
  const baseModel = baseDrop.model;
  const quoteModel = quoteDrop.model;
  assert(
    baseModel instanceof Gtk.StringList && quoteModel instanceof Gtk.StringList,
    "Selector models missing",
  );
  assert(baseModel.get_string(0) === "Manual value", "Base placeholder missing");
  assert(quoteModel.get_string(0) === "Manual value", "Quote placeholder missing");
  assert(selected(baseDrop) === 1, "Base dropdown did not reflect the manual base");
  assert(selected(quoteDrop) === 1, "Quote dropdown did not reflect the manual quote");
  baseDrop.selected = 2;
  assert(baseEntry.text === "ETH", "Base selector did not update manual base");
  assert(selected(quoteDrop) === 0, "Incompatible quote did not map to manual placeholder");
  assert(quoteEntry.text === "USD", "Manual quote entry changed with incompatible base");
  quoteDrop.selected = 1;
  assert(entryText(quoteEntry) === "EUR", "Valid quote selection did not update manual quote");
  baseDrop.selected = 1;
  assert(entryText(baseEntry) === "BTC", "Reverse base selection did not update manual base");
  assert(selected(quoteDrop) === 0, "Incompatible EUR did not map to manual placeholder");
  quoteDrop.selected = 1;
  assert(
    entryText(quoteEntry) === "USD",
    "Valid reverse quote selection did not update manual quote",
  );
  baseDrop.selected = 2;
  assert(entryText(quoteEntry) === "USD", "Changing base mutated the incompatible manual quote");
  assert(selected(quoteDrop) === 0, "Incompatible USD did not show the manual placeholder");
  quoteEntry.text = "JPY";
  assert(quoteEntry.text === "JPY", "Manual quote edit was not retained");
  assert(selected(quoteDrop) === 0, "Manual quote edit did not retain placeholder selection");
}

async function checkCatalogSelection(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  const [saved] = settings.get_strv("indicators");
  assert(saved !== undefined, "Catalog fixture indicator missing");
  const [editor] = rows(page);
  assert(editor !== undefined, "Catalog fixture editor missing");
  const baseEntry = find(
    editor,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Base",
    "Base",
  );
  const quoteEntry = find(
    editor,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
  setCatalogFetcherForTests(catalogFixture);
  try {
    button(editor, "Load markets").emit("clicked");
    await settle();
    const selectors = [...descendants(editor)].filter((widget) => widget instanceof Gtk.DropDown);
    const [baseDrop, quoteDrop] = selectors;
    assert(baseDrop !== undefined && quoteDrop !== undefined, "Catalog selectors missing");
    checkSelectorContract(baseDrop, quoteDrop, baseEntry, quoteEntry);
    button(page, "Apply").emit("clicked");
    await settle();
    const [applied] = settings.get_strv("indicators");
    assert(applied !== undefined, "Catalog edit was not saved");
    const savedOptions = parseIndicator(applied);
    assert(
      savedOptions.base === "ETH" && savedOptions.quote === "JPY",
      "Manual Apply did not preserve selector edits",
    );
  } finally {
    setCatalogFetcherForTests(undefined);
    settings.set_strv("indicators", [initial, "invalid JSON"]);
    button(page, "Discard and reload").emit("clicked");
  }
}
function firstSaved(settings: Gio.Settings): string {
  const [raw] = settings.get_strv("indicators");
  assert(raw !== undefined, "Saved indicator missing");
  return raw;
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
  assert(parseIndicator(firstSaved(settings)).quote === "GEL", "Valid edit not saved");
  assert(quote(page) === editor, "Apply recreated the editor");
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
  assert(firstSaved(settings) === initial, "External settings overwritten");
  assert(quote(page).text === "EUR", "External change discarded the dirty draft");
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
  const window = new Adw.PreferencesWindow({ default_height: 700, default_width: 600 });
  const page = new Adw.PreferencesPage({ title: "Indicators" });
  const controller = new PreferencesController(settings, (text) => text, page);
  // oxlint-disable-next-line typescript/no-deprecated
  window.add(page);
  window.connect("close-request", () => controller.close(window));
  window.present();
  try {
    await settle();
    assert(window.get_mapped(), "Preferences not mapped");
    await checkCatalogRequestLifecycle();
    checkBaseConditionedGtkChoices();
    checkCoinGeckoTargetGtkChoices();
    await checkCatalogSelection(page, settings, initial);
    await checkEditorCatalogBaseChanges(page, settings, initial);
    await checkEditing(page, settings, initial);
    checkReorder(page, settings);
    await checkOverflow(page, settings, initial);
    print("MARKET_QUOTES_PREFS_SMOKE_OK");
  } finally {
    window.destroy();
  }
}

await main();
